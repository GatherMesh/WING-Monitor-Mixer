<template>
  <a href="design/index.html">Open WING Monitor Mixer</a>
</template>

<script setup lang="ts">
// Keep the standalone mixer and the Quasar entry point on the same UI.
const invitation = new URLSearchParams(location.hash.slice(1));
for (const code of new URLSearchParams(location.search).getAll("code"))
  invitation.append("code", code);
window.location.replace(
  "design/index.html" +
    (invitation.has("code") ? "#" + invitation.toString() : "")
);
</script>
