use reqwest::Client;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

// 统一清理 Emby 地址，避免用户输入末尾斜杠导致接口路径重复。
fn normalize_server_url(server_url: &str) -> String {
    let trimmed = server_url.trim().trim_end_matches('/');
    trimmed.strip_suffix("/emby").unwrap_or(trimmed).to_string()
}

// 构造 Emby 认证头，Emby 登录接口要求客户端信息放在该头里。
fn emby_auth_header() -> String {
    r#"MediaBrowser Client="sandwich-littletool", Device="Windows", DeviceId="sandwich-littletool-tauri", Version="0.1.0""#.to_string()
}

// 将 reqwest 错误转换成页面可读的提示文本。
fn request_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        return "连接 Emby 超时，请检查服务器地址和网络".to_string();
    }
    error.to_string()
}

#[tauri::command]
pub async fn emby_authenticate(
    server_url: String,
    username: String,
    password: String,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/AuthenticateByName", server_url);

    // 使用用户名密码登录，返回值里包含 User.Id 和 AccessToken。
    let response = client
        .post(url)
        .header("X-Emby-Authorization", emby_auth_header())
        .json(&json!({
            "Username": username,
            "Pw": password,
        }))
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("Emby 登录失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_libraries(
    server_url: String,
    user_id: String,
    access_token: String,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/{}/Views", server_url, user_id);

    // 获取当前登录用户可见的所有媒体库。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取媒体库失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_library_items(
    server_url: String,
    user_id: String,
    library_id: String,
    access_token: String,
    favorite_only: bool,
    start_index: i64,
    limit: i64,
    item_type: Option<String>,
    item_filters: Option<String>,
    video_type: Option<String>,
    search_term: Option<String>,
    production_year: Option<i64>,
    sort_by: Option<String>,
    sort_order: Option<String>,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/{}/Items", server_url, user_id);
    let safe_start_index = start_index.max(0).to_string();
    let safe_limit = limit.clamp(1, 100).to_string();
    let include_item_types = match item_type.as_deref() {
        Some("Movie") => "Movie",
        Some("Series") => "Series",
        Some("Video") => "Video",
        // 收藏演员列表复用通用 Items 查询，只额外放行 Emby 的 Person 类型。
        Some("Person") => "Person",
        _ => "Movie,Series,Video",
    };

    // 筛选字段只接收 Emby swagger 中明确列出的值，避免把任意前端字符串透传给服务端。
    let safe_filters = item_filters
        .unwrap_or_default()
        .split(',')
        .filter_map(|filter| match filter.trim() {
            "IsUnplayed" => Some("IsUnplayed"),
            "IsPlayed" => Some("IsPlayed"),
            "IsFavorite" => Some("IsFavorite"),
            "IsResumable" => Some("IsResumable"),
            "Likes" => Some("Likes"),
            "Dislikes" => Some("Dislikes"),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join(",");
    // Favorites are queried across all visible libraries and combined with any additional UI filters.
    let safe_filters = if favorite_only
        && !safe_filters.split(',').any(|filter| filter == "IsFavorite")
    {
        if safe_filters.is_empty() {
            "IsFavorite".to_string()
        } else {
            format!("IsFavorite,{}", safe_filters)
        }
    } else {
        safe_filters
    };
    let safe_video_type = match video_type.as_deref() {
        Some("videofile") => Some("videofile"),
        Some("dvd") => Some("dvd"),
        Some("bluray") => Some("bluray"),
        Some("iso") => Some("iso"),
        _ => None,
    };

    // 排序字段只允许来自前端下拉项的白名单，避免把任意参数透传给 Emby。
    let safe_sort_by = match sort_by.as_deref() {
        Some("DateCreated") => "DateCreated",
        Some("PremiereDate") => "PremiereDate",
        Some("CommunityRating") => "CommunityRating",
        Some("Height") => "Height",
        Some("Container") => "Container",
        Some("DatePlayed") => "DatePlayed",
        Some("PlayCount") => "PlayCount",
        Some("Runtime") => "Runtime",
        _ => "SortName",
    };
    let safe_sort_order = match sort_order.as_deref() {
        Some("Descending") => "Descending",
        _ => "Ascending",
    };
    let trimmed_search_term = search_term.unwrap_or_default().trim().to_string();
    let safe_production_year = production_year.filter(|year| (1900..=2100).contains(year));
    let mut query = vec![
        ("Recursive", "true".to_string()),
        ("IncludeItemTypes", include_item_types.to_string()),
        (
            "Fields",
            // 列表展示和图片样式切换需要这些字段；排序字段由 SortBy 交给 Emby 服务端处理。
            "ProductionYear,PrimaryImageAspectRatio,PremiereDate,DateCreated,CommunityRating,RunTimeTicks,Width,Height"
                .to_string(),
        ),
        // 收藏按钮依赖每个条目的当前用户数据，显式开启以保证列表返回 IsFavorite。
        ("EnableUserData", "true".to_string()),
        ("EnableImageTypes", "Primary,Backdrop".to_string()),
        ("SortBy", safe_sort_by.to_string()),
        ("SortOrder", safe_sort_order.to_string()),
        ("StartIndex", safe_start_index),
        ("Limit", safe_limit),
    ];

    // Omitting ParentId follows GET /Users/{UserId}/Items and returns favorites from every library.
    if !favorite_only {
        query.push(("ParentId", library_id));
    }

    if !trimmed_search_term.is_empty() {
        query.push(("SearchTerm", trimmed_search_term));
    }

    if let Some(year) = safe_production_year {
        query.push(("Years", year.to_string()));
    }

    if !safe_filters.is_empty() {
        query.push(("Filters", safe_filters));
    }

    if let Some(video_type) = safe_video_type {
        query.push(("VideoTypes", video_type.to_string()));
    }

    // 按前端筛选、排序和滚动位置分页拉取，避免一次性加载大型媒体库。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&query)
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取媒体列表失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_set_item_favorite(
    server_url: String,
    user_id: String,
    item_id: String,
    access_token: String,
    is_favorite: bool,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!(
        "{}/emby/Users/{}/FavoriteItems/{}",
        server_url, user_id, item_id
    );

    // Swagger 约定 POST 标记收藏、DELETE 取消收藏，两者都返回最新 UserItemDataDto。
    let request = if is_favorite {
        client.post(url)
    } else {
        client.delete(url)
    };
    let response = request
        .header("X-Emby-Token", access_token)
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("更新收藏状态失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_item_detail(
    server_url: String,
    user_id: String,
    item_id: String,
    access_token: String,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/{}/Items/{}", server_url, user_id, item_id);
    let fields = [
        "Genres",
        "Tags",
        "Studios",
        "People",
        "MediaSources",
        "Overview",
        "Path",
        "ProductionYear",
        "PremiereDate",
        "DateCreated",
        "CommunityRating",
        "OfficialRating",
        "RunTimeTicks",
        "Chapters",
        "PrimaryImageAspectRatio",
        "BackdropImageTags",
        "ScreenshotImageTags",
    ]
    .join(",");

    // 详情页需要一次拿齐元数据、章节、演职人员、媒体流和图片标签，避免前端反复拼接口。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[("Fields", fields)])
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取媒体详情失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_person_detail(
    server_url: String,
    user_id: String,
    person_id: String,
    access_token: String,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/{}/Items/{}", server_url, user_id, person_id);
    let fields = [
        "Overview",
        "Genres",
        "Tags",
        "Studios",
        "ProviderIds",
        "ExternalUrls",
        "ProductionLocations",
        "PremiereDate",
        "DateCreated",
        "PrimaryImageAspectRatio",
        "BackdropImageTags",
    ]
    .join(",");

    // 人物详情沿用 Emby item 详情接口，只读取页面展示需要的资料字段。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[("Fields", fields)])
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取人物详情失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_person_items(
    server_url: String,
    user_id: String,
    person_id: String,
    access_token: String,
    start_index: i64,
    limit: i64,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Users/{}/Items", server_url, user_id);
    let safe_start_index = start_index.max(0).to_string();
    let safe_limit = limit.clamp(1, 100).to_string();
    let fields = "ProductionYear,PrimaryImageAspectRatio,PremiereDate,DateCreated,CommunityRating";

    // 按 PersonIds 查询该人物关联的影片，并分页返回给前端合并成完整列表。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[
            ("Recursive", "true".to_string()),
            ("IncludeItemTypes", "Movie,Series,Video,Episode".to_string()),
            ("PersonIds", person_id),
            ("Fields", fields.to_string()),
            ("SortBy", "PremiereDate,SortName".to_string()),
            ("SortOrder", "Descending".to_string()),
            ("StartIndex", safe_start_index),
            ("Limit", safe_limit),
        ])
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取人物影片失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn emby_get_similar_items(
    server_url: String,
    user_id: String,
    item_id: String,
    access_token: String,
    limit: i64,
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Items/{}/Similar", server_url, item_id);
    let safe_limit = limit.clamp(1, 30).to_string();
    let fields = "ProductionYear,PrimaryImageAspectRatio,PremiereDate,DateCreated,CommunityRating";

    // 更多类似内容沿用 Emby 的相似推荐接口，前端只负责横向展示。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[
            ("UserId", user_id),
            ("Limit", safe_limit),
            ("Fields", fields.to_string()),
        ])
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取更多类似失败：HTTP {}", response.status()));
    }

    response.json::<Value>().await.map_err(request_error)
}

#[tauri::command]
pub async fn cache_emby_image(
    app: AppHandle,
    server_url: String,
    item_id: String,
    access_token: String,
    image_type: Option<String>,
    image_index: Option<i64>,
    max_width: Option<i64>,
) -> Result<String, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let safe_image_type = match image_type.as_deref() {
        Some("Backdrop") => "Backdrop",
        Some("Screenshot") => "Screenshot",
        Some("Chapter") => "Chapter",
        Some("Art") => "Art",
        Some("Thumb") => "Thumb",
        Some("Logo") => "Logo",
        Some("Banner") => "Banner",
        Some("Disc") => "Disc",
        _ => "Primary",
    };
    let safe_image_index = image_index.unwrap_or(0).max(0);
    let safe_max_width = max_width.unwrap_or(360).clamp(120, 1920).to_string();
    let url = if safe_image_type == "Primary" {
        format!("{}/emby/Items/{}/Images/Primary", server_url, item_id)
    } else {
        format!(
            "{}/emby/Items/{}/Images/{}/{}",
            server_url, item_id, safe_image_type, safe_image_index
        )
    };

    // Emby 图片先缓存到应用缓存目录，再交给 Tauri asset 协议展示，避免 CSP 拦截远程图片。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[("maxWidth", safe_max_width), ("quality", "80".to_string())])
        .send()
        .await
        .map_err(request_error)?;

    if !response.status().is_success() {
        return Err(format!("获取海报失败：HTTP {}", response.status()));
    }

    let bytes = response.bytes().await.map_err(request_error)?;
    let cache_dir: PathBuf = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("emby-posters");
    fs::create_dir_all(&cache_dir).map_err(|error| error.to_string())?;

    let image_path = cache_dir.join(format!("{}-{}-{}.jpg", item_id, safe_image_type, safe_image_index));
    fs::write(&image_path, bytes).map_err(|error| error.to_string())?;

    Ok(image_path.to_string_lossy().into_owned())
}
