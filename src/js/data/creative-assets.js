import media from "virtual:admin-media";
import opening from "../../assets/creatives/priority-1/varwin-opening.mp4?url";

// Priority belongs to a gallery slot, even when its file changes.
const slots = [
  [
    "2022-daniil-b",
    "2024-artem-y",
    "2024-kirill-p",
    "2024-vlad-l",
    "2025-artem-y",
    "Frame 6",
    "news06-eng-square",
    "ozon-astana",
    "ozon-cat",
    "saasoft",
    "siyay",
    "youtube-cloud-in-a-jar",
  ],
  [
    "2023-serega-greb",
    "2024-lyosha-g",
    "2024-serega-g",
    "2025-egor-v",
    "2025-lev-g",
    "2025-rostislav",
    "kerber-2026-vanya-n",
    "news01-eng-square",
    "news03-eng-square",
    "news04-eng-square",
    "news07-eng-square",
    "news08-eng-square",
    "ozon-blankets",
    "ulyana",
    "vanya-d",
    "DRVLAD",
    "youtube-birthday-100k",
  ],
  [
    "2023-anton-p",
    "2024-anton-p",
    "2024-vitaliy-n",
    "2025-tanya-p",
    "nastya-ch",
    "news02-eng-square",
    "news05-eng-square",
    "news09-eng-square",
  ],
];
export const creativeAssets = slots.flatMap((ids, index) =>
  ids.map((id) => {
    const image = media["image.creative." + id];
    if (!image) throw new Error("Missing creative image: " + id);
    return { id, priority: index + 1, ...image };
  }),
);
creativeAssets.push({ id: "varwin-opening", priority: 1, src: opening });

const creativeIds = new Set();
for (const creative of creativeAssets) {
  if (creativeIds.has(creative.id)) throw new Error(`Duplicate creative ID: ${creative.id}`);
  creativeIds.add(creative.id);
}
