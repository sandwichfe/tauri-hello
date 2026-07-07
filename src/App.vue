<script setup lang="ts">
import { RouterView } from 'vue-router';
</script>

<template>
    <RouterView />
</template>


<style>
html,
body {
  padding: 0;
  margin: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

/* The Tauri window should not create body-level scrollbars; pages manage their own overflow. */
#app {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
</style>

