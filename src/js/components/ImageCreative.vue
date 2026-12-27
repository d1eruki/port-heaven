<!-- Изображение креатива с адаптивными форматами и кнопкой просмотра из галереи. -->
<template>
  <button
    class="vanilla-tilt-creatives group block h-fit w-full overflow-hidden hover:z-100"
    type="button"
    :aria-label="previewLabel"
    aria-haspopup="dialog"
    @click="emit('preview', $event, image)"
  >
    <picture class="contents">
      <source
        v-for="source in imageSources"
        :key="source.type"
        :type="source.type"
        :srcset="source.srcset"
        :sizes="imageSizes"
      />
      <img
        ref="image"
        class="h-auto w-full transition-all duration-1000 ease-in-out effects:max-lg:transform-gpu"
        :src="creativeSrc"
        :alt="creativeAlt"
        :width="imageWidth"
        :height="imageHeight"
        loading="lazy"
        decoding="async"
      />
    </picture>
  </button>
</template>

<script setup>
import { ref } from "vue";

defineProps({
  creativeSrc: { type: String, required: true },
  creativeAlt: { type: String, required: true },
  imageSources: { type: Array, default: () => [] },
  imageSizes: { type: String, required: true },
  imageWidth: { type: Number, default: undefined },
  imageHeight: { type: Number, default: undefined },
  previewLabel: { type: String, required: true },
});

const emit = defineEmits(["preview"]);
const image = ref(null);
</script>
