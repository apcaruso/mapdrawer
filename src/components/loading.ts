// The splash overlay shown while a map is being generated
import { select } from "d3";

const fade = (id: string, opacity: number, duration: number) =>
  select(`#${id}`).transition().duration(duration).style("opacity", String(opacity));

export function showLoading(): void {
  select("#loading").style("display", null);
  fade("loading", 1, 200);
  for (const id of ["optionsContainer", "toolPalette", "toolOptions"]) fade(id, 0, 100);
  fade("tooltip", 0, 200);
}

export function hideLoading(): void {
  // gone once unseen: its spinning rose would have the browser work out a frame of the whole page 60 times a second
  fade("loading", 0, 3000).on("end", () => select("#loading").style("display", "none"));
  for (const id of ["optionsContainer", "toolPalette", "toolOptions"]) fade(id, 1, 2000);
  fade("tooltip", 1, 3000);
}
