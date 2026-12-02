import type { WalkSession } from "@/lib/strava/types";

export type Medal = {
  id: string;
  icon: string;
  label: string;
  title: string;
};

const TEN_K_METERS = 10_000;

function ordinal(count: number): string {
  const remainder100 = count % 100;
  if (remainder100 >= 11 && remainder100 <= 13) return `${count}th`;
  switch (count % 10) {
    case 1:
      return `${count}st`;
    case 2:
      return `${count}nd`;
    case 3:
      return `${count}rd`;
    default:
      return `${count}th`;
  }
}

/**
 * Playful medals keyed by walk id:
 * - 🏆 "Longest run" for every walk tying the all-time longest distance
 * - 🏅 "1st 10k", "2nd 10k", … for each walk reaching 10 km, oldest first
 */
export function medalMap(walks: WalkSession[]): Map<string, Medal[]> {
  const medals = new Map<string, Medal[]>();
  if (walks.length === 0) return medals;

  const ordered = [...walks].sort((a, b) => {
    if (a.startLocal === b.startLocal) return 0;
    return a.startLocal < b.startLocal ? -1 : 1;
  });

  let tenKCount = 0;
  for (const walk of ordered) {
    if (walk.distanceM >= TEN_K_METERS) {
      tenKCount += 1;
      const label = `${ordinal(tenKCount)} 10k`;
      medals.set(walk.id, [
        ...(medals.get(walk.id) ?? []),
        {
          id: `10k-${tenKCount}`,
          icon: "🏅",
          label,
          title: `${label} · ${ordinal(tenKCount)} time reaching 10 km`,
        },
      ]);
    }
  }

  const longestM = ordered.reduce((max, walk) => Math.max(max, walk.distanceM), 0);
  if (longestM > 0) {
    for (const walk of ordered) {
      if (walk.distanceM === longestM) {
        medals.set(walk.id, [
          {
            id: "longest-run",
            icon: "🏆",
            label: "Longest run",
            title: "Longest distance so far",
          },
          ...(medals.get(walk.id) ?? []),
        ]);
      }
    }
  }

  return medals;
}
