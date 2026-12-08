import { NextRequest, NextResponse } from "next/server";
import {
  didBackgroundWork,
  processBackgroundWork,
  type BackgroundProcessSummary,
} from "@/lib/background-processors";
import {
  isProcessorAuthorized,
  isVercelCronAuthorized,
} from "@/lib/processor-auth";

// Each processing pass claims one job, so a single pass per cron tick drains
// at most one job a minute. Keep running passes until the queue is empty or
// the time budget is spent (stays under the route's maxDuration).
const DRAIN_BUDGET_MS = 45_000;

async function drainWithinBudget(): Promise<BackgroundProcessSummary> {
  const deadline = Date.now() + DRAIN_BUDGET_MS;
  let summary = await processBackgroundWork();
  while (summary.ok && didBackgroundWork(summary) && Date.now() < deadline) {
    summary = await processBackgroundWork();
  }
  return summary;
}

async function buildProcessResponse() {
  const summary = await drainWithinBudget();

  return NextResponse.json(
    {
      ok: summary.ok,
      taskSummary: summary.taskSummary
        ? {
            ...summary.taskSummary,
            errors: summary.taskSummary.errors.slice(0, 20),
          }
        : null,
      taskError: summary.taskError,
      sendSummary: summary.sendSummary
        ? {
            ...summary.sendSummary,
            errors: summary.sendSummary.errors.slice(0, 20),
          }
        : null,
      sendError: summary.sendError,
    },
    { status: summary.ok ? 200 : 500 }
  );
}

export async function handleBackgroundProcessGet(req: NextRequest) {
  if (!isVercelCronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return await buildProcessResponse();
  } catch (error) {
    console.error("Background task processing failed:", error);
    return NextResponse.json(
      { ok: false, error: "Failed to process background tasks" },
      { status: 500 }
    );
  }
}

export async function handleBackgroundProcessPost(req: NextRequest) {
  if (!isProcessorAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return await buildProcessResponse();
  } catch (error) {
    console.error("Background task processing failed:", error);
    return NextResponse.json(
      { ok: false, error: "Failed to process background tasks" },
      { status: 500 }
    );
  }
}
