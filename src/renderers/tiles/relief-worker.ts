// Works out the lie of the land away from the page: it takes the better part of a second
import { buildReliefField, type Land } from "./relief-field";

addEventListener("message", ({ data }: MessageEvent<Land>) => {
  const field = buildReliefField(data);
  postMessage(field, { transfer: [field.heights.buffer, field.rough.buffer] });
});
