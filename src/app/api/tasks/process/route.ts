import { NextRequest } from "next/server";
import {
  handleBackgroundProcessGet,
  handleBackgroundProcessPost,
} from "@/lib/background-process-route";

export const dynamic = "force-dynamic";
// The drain stops starting passes after 45 s; leave room for a final long pass.
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  return handleBackgroundProcessGet(req);
}

export async function POST(req: NextRequest) {
  return handleBackgroundProcessPost(req);
}
