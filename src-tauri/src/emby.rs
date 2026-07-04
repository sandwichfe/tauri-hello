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
) -> Result<Value, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let mut all_items: Vec<Value> = Vec::new();
    let mut start_index = 0;
    let page_size = 200;
    let mut total_count = 0;

    // 分页拉取媒体库内容，避免媒体较多时只拿到第一页。
    loop {
        let url = format!("{}/emby/Users/{}/Items", server_url, user_id);
        let start_index_text = start_index.to_string();
        let page_size_text = page_size.to_string();
        let response = client
            .get(url)
            .header("X-Emby-Token", access_token.clone())
            .query(&[
                ("ParentId", library_id.as_str()),
                ("Recursive", "true"),
                ("IncludeItemTypes", "Movie,Series,Video"),
                ("Fields", "ProductionYear,PrimaryImageAspectRatio"),
                ("SortBy", "SortName"),
                ("SortOrder", "Ascending"),
                ("StartIndex", start_index_text.as_str()),
                ("Limit", page_size_text.as_str()),
            ])
            .send()
            .await
            .map_err(request_error)?;

        if !response.status().is_success() {
            return Err(format!("获取媒体列表失败：HTTP {}", response.status()));
        }

        let page = response.json::<Value>().await.map_err(request_error)?;
        let items = page
            .get("Items")
            .and_then(|items| items.as_array())
            .cloned()
            .unwrap_or_default();
        total_count = page
            .get("TotalRecordCount")
            .and_then(|count| count.as_i64())
            .unwrap_or(items.len() as i64);

        let received_count = items.len();
        all_items.extend(items);

        if received_count < page_size || all_items.len() >= total_count as usize {
            break;
        }
        start_index += page_size;
    }

    Ok(json!({
        "Items": all_items,
        "TotalRecordCount": total_count,
    }))
}

#[tauri::command]
pub async fn cache_emby_image(
    app: AppHandle,
    server_url: String,
    item_id: String,
    access_token: String,
) -> Result<String, String> {
    let server_url = normalize_server_url(&server_url);
    let client = Client::new();
    let url = format!("{}/emby/Items/{}/Images/Primary", server_url, item_id);

    // 海报先缓存到应用缓存目录，再交给 Tauri asset 协议展示，避免 CSP 拦截远程图片。
    let response = client
        .get(url)
        .header("X-Emby-Token", access_token)
        .query(&[("maxWidth", "360"), ("quality", "80")])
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

    let image_path = cache_dir.join(format!("{}.jpg", item_id));
    fs::write(&image_path, bytes).map_err(|error| error.to_string())?;

    Ok(image_path.to_string_lossy().into_owned())
}
