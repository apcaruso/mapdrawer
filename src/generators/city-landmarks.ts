// The buildings a city is known by, seen from above: each a drawing in metres around its middle, looking east
import type { Point } from "@/utils/convexUtils";

export const LANDMARK_KINDS = [
  "church",
  "cathedral",
  "monastery",
  "castle",
  "palace",
  "hall",
  "arena",
  "tower",
  "mill"
] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

/** a building drawn by hand: where it stands from the middle of its city, and which way it looks */
export interface DrawnLandmark {
  kind: LandmarkKind;
  x: number;
  y: number;
  turn: number; // radians, clockwise from east
}

export interface LandmarkShape {
  rings: Point[][]; // a ring that goes the other way around is a hole in the one it lies in
  yard: Point[]; // convex: the ground no house stands on
  walls: Point[][]; // closed ones end where they start
  towers: Point[];
}

const getBox = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1]
];

const getRound = (radius: number, sides: number, long = 1): Point[] =>
  Array.from({ length: sides }, (_, i) => {
    const angle = ((i + 0.5) / sides) * 2 * Math.PI;
    return [Math.cos(angle) * radius * long, Math.sin(angle) * radius];
  });

/** a cross with a round end to the east */
export function getChurch(half: number): Point[] {
  const [wide, arm] = [0.24, 0.52];
  const side: Point[] = [
    [-1, -wide],
    [0.1, -wide],
    [0.1, -arm],
    [0.5, -arm],
    [0.5, -wide],
    [0.85, -wide],
    [1, -wide / 2]
  ];
  const other = side.map(([x, y]): Point => [x, -y]).reverse();
  return [...side, ...other].map(([x, y]) => [x * half, y * half]);
}

const move = (ring: Point[], dx: number, dy: number): Point[] => ring.map(([x, y]) => [x + dx, y + dy]);
const close = (ring: Point[]): Point[] => [...ring, ring[0]];

const CASTLE = getRound(52, 7, 1.12);

const SHAPES: Record<LandmarkKind, Partial<LandmarkShape> & Pick<LandmarkShape, "rings" | "yard">> = {
  church: { rings: [getChurch(26)], yard: getRound(33, 10, 1.1) },
  cathedral: {
    rings: [getChurch(52), getBox(-60, -20, -48, -7), getBox(-60, 7, -48, 20)],
    yard: getRound(60, 12, 1.2)
  },
  monastery: {
    // a cloister around its garden, with the church along the north side
    rings: [getBox(-26, -14, 26, 34), getBox(-15, -4, 15, 23).reverse(), move(getChurch(33), 0, -24)],
    yard: getBox(-46, -52, 46, 46)
  },
  castle: {
    rings: [getBox(-13, -13, 13, 13), getBox(-36, 18, -8, 30), getBox(12, 20, 32, 31), getBox(-34, -28, -23, -4)],
    yard: getRound(62, 14, 1.12),
    walls: [close(CASTLE)],
    towers: CASTLE
  },
  palace: {
    rings: [
      [
        [-34, -30],
        [34, -30],
        [34, -16],
        [-20, -16],
        [-20, 16],
        [34, 16],
        [34, 30],
        [-34, 30]
      ]
    ],
    yard: getBox(-44, -40, 66, 40)
  },
  hall: { rings: [getBox(-20, -8, 20, 8), getBox(-5, 8, 5, 13)], yard: getBox(-27, -15, 27, 20) },
  arena: { rings: [getRound(40, 28, 1.25), getRound(22, 28, 1.45).reverse()], yard: getRound(50, 16, 1.22) },
  tower: { rings: [getRound(7, 12)], yard: getRound(14, 10) },
  mill: {
    rings: [getRound(5.5, 10), getBox(5, -14, 7.5, 14)],
    yard: getRound(17, 10)
  }
};

/** the building where it stands */
export function getLandmark({ kind, x, y, turn }: DrawnLandmark): LandmarkShape {
  const { rings, yard, walls = [], towers = [] } = SHAPES[kind] ?? SHAPES.hall;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const place = (ring: Point[]) => ring.map(([u, v]): Point => [x + u * cos - v * sin, y + u * sin + v * cos]);
  return { rings: rings.map(place), yard: place(yard), walls: walls.map(place), towers: place(towers) };
}
