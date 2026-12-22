// What of a city is drawn by hand, in metres from its middle: the rest is laid out around it
import type { Point } from "@/utils/convexUtils";
import type { DrawnLandmark } from "./city-landmarks";

export const DRAWN_WARDS = ["rich", "craft", "poor", "harbour", "suburb", "park", "plaza", "field"] as const;
export type DrawnWardKind = (typeof DRAWN_WARDS)[number]; // a field is where the city has nothing

export interface DrawnWard {
  kind: DrawnWardKind;
  x: number; // the ward this place is in, however the wards change
  y: number;
}

export interface CitySketch {
  // what the city was when it was first drawn, and keeps to from then on
  radius: number;
  temple?: Point;
  citadel?: Point;
  wards?: DrawnWard[];
  streets?: Point[][];
  walls?: Point[][]; // rings, not closed: they take the place of the ones the city raises
  landmarks?: DrawnLandmark[];
}

/** how far from the middle anything is drawn */
export function getSketchReach({ wards = [], streets = [], walls = [], landmarks = [] }: CitySketch): number {
  let reach = 0;
  const see = (x: number, y: number) => {
    reach = Math.max(reach, Math.hypot(x, y));
  };
  for (const { x, y } of [...wards, ...landmarks]) see(x, y);
  for (const point of [...streets, ...walls].flat()) see(...point);
  return reach;
}

export const isEmptySketch = ({ wards, streets, walls, landmarks }: CitySketch): boolean =>
  ![wards, streets, walls, landmarks].some(list => list?.length);

/** the drawing on a map that was turned or mirrored, by where the map took the ways east and south */
export function turnSketch(sketch: CitySketch, east: Point, south: Point): CitySketch {
  const [across, down] = [Math.hypot(...east), Math.hypot(...south)];
  const turn = ([x, y]: Point): Point => [
    (x * east[0]) / across + (y * south[0]) / down,
    (x * east[1]) / across + (y * south[1]) / down
  ];
  const turnPlace = <T extends { x: number; y: number }>(place: T): T => {
    const [x, y] = turn([place.x, place.y]);
    return { ...place, x, y };
  };
  const { temple, citadel, wards, streets, walls, landmarks } = sketch;
  return {
    ...sketch,
    ...(temple && { temple: turn(temple) }),
    ...(citadel && { citadel: turn(citadel) }),
    ...(wards && { wards: wards.map(turnPlace) }),
    ...(streets && { streets: streets.map(line => line.map(turn)) }),
    ...(walls && { walls: walls.map(ring => ring.map(turn)) }),
    ...(landmarks && {
      landmarks: landmarks.map(landmark => {
        const [x, y] = turn([Math.cos(landmark.turn), Math.sin(landmark.turn)]);
        return { ...turnPlace(landmark), turn: Math.atan2(y, x) };
      })
    })
  };
}
