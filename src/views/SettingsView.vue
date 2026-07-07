<template>
  <section class="settings-view">
    <!-- Settings has its own route so future global preferences can live outside feature pages. -->
    <h2>设置</h2>
    <p>这里是设置页面的内容。</p>
  </section>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  padding: 20px;
  box-sizing: border-box;
  color: #1f2937;
}

.settings-view h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.settings-view p {
  margin: 0;
  color: #6b7280;
  font-size: 15px;
}
</style>
