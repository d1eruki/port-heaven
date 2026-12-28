import media from "virtual:admin-media";
import { t } from "../libraries/i18n";

export const createReviews = () => {
  const positions = [
    { layout: "row-start-1 lg:col-start-2 lg:row-start-1", rotation: -2 },
    { layout: "row-start-2 lg:col-start-1 lg:row-start-2", rotation: 2 },
    { layout: "row-start-4 lg:col-start-3 lg:row-start-2", rotation: -2 },
    { layout: "row-start-5 lg:col-start-2 lg:row-start-3", rotation: 2 },
  ];
  return ["review-1", "review-3", "review-4", "review-5"]
    .map((id) => ({ id, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ id }, index) => ({
      ...media["image.review." + id],
      id,
      get alt() {
        return t("review." + id + ".alt");
      },
      layout: positions[index].layout,
      style: {
        "--review-rotation": `${positions[index].rotation}deg`,
      },
    }));
};
