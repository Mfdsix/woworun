import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId } from "@/lib/auth/session";
import { saveElevation } from "@/lib/manual/routes";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bodySchema = z.object({
  /** meters; null clears the value */
  elevationGainM: z.number().min(0).max(100000).nullable(),
});

type Params = { params: Promise<{ id: string }> };

/**
 * Set (or clear) one activity's elevation gain. Used when a GPX is
 * re-attached and when the route backfill fills old walks.
 */
export async function PUT(
  request: Request,
  { params }: Params,
): Promise<NextResponse> {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity id." }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const saved = await saveElevation(userId, id, parsed.data.elevationGainM);
    if (!saved) {
      return NextResponse.json({ error: "Activity not found." }, { status: 404 });
    }
    return NextResponse.json(
      { elevationGainM: parsed.data.elevationGainM },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("elevation_save_failed", error);
    return NextResponse.json({ error: "Could not save the elevation." }, { status: 500 });
  }
}
