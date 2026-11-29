<script setup lang="ts">
/**
 * Background dot field (design/rev5/concept-rev5.md). The grid of dots never moves. Three soft "clouds" of
 * light drift over it and fade in and out, each on its own slow loop, so no two minutes look the same.
 *
 * Cost: the motion is CSS only, on `transform` and `opacity`, which the browser runs on the compositor
 * (no script, no layout, no repaint of the grid), in small steps a few times a second. A cloud is a box
 * with a radial mask that slides; the dot layer inside it slides the opposite way by the same amount, so
 * the dots stay where they are and only the light moves. Hidden tabs do not render at all.
 * Still when the visitor prefers reduced motion or has switched it off, and by default on a phone or a touch
 * screen (`useBackdrop`). Still, the field is painted once and keeps no layers.
 */
const { moving } = useBackdrop()
</script>

<template>
  <div class="dot-field" :class="{ still: moving === false, moving: moving === true }" aria-hidden="true">
    <div class="dot-cloud cloud-a"><i /></div>
    <div class="dot-cloud cloud-b"><i /></div>
    <div class="dot-cloud cloud-c"><i /></div>
  </div>
</template>
