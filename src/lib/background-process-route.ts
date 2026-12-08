import { NextRequest, NextResponse } from "next/server";
import {
  processBackgroundWork,
  type BackgroundProcessSummary,
} from "@/lib/background-processors";
import type { SendJobProcessSummary } from "@/lib/send-job-processor";
import type { ScheduledTaskProcessSummary } from "@/lib/task-processor";
import {
  isProcessorAuthorized,
  isVercelCronAuthorized,
} from "@/lib/processor-auth";

// Each processing pass claims one job, so a single pass per cron tick drains
// at most one job a minute. Keep starting passes until the queue stops moving
// or 45 s have passed. A pass started near the deadline can run longer, so the
// routes keep a much higher maxDuration.
const DRAIN_BUDGET_MS = 45_000;

function madeProgress(summary: BackgroundProcessSummary): boolean {
  // A claimed job that sent nothing (e.g. recipients still "sending" on another
  // worker) is not progress; looping on it would spin until the deadline.
  return (
    (summary.taskSummary?.tasksClaimed ?? 0) > 0 ||
    (summary.taskSummary?.tasksRequeued ?? 0) > 0 ||
    (summary.sendSummary?.recipientsProcessed ?? 0) > 0 ||
    (summary.sendSummary?.jobsCompleted ?? 0) > 0
  );
}

function addTaskSummaries(
  a: ScheduledTaskProcessSummary | null,
  b: ScheduledTaskProcessSummary | null
): ScheduledTaskProcessSummary | null {
  if (!a || !b) return b ?? a;
  return {
    tasksClaimed: a.tasksClaimed + b.tasksClaimed,
    tasksCompleted: a.tasksCompleted + b.tasksCompleted,
    tasksFailed: a.tasksFailed + b.tasksFailed,
    tasksRequeued: a.tasksRequeued + b.tasksRequeued,
    sendJobsDispatched: a.sendJobsDispatched + b.sendJobsDispatched,
    campaignStepsProcessed: a.campaignStepsProcessed + b.campaignStepsProcessed,
    campaignWaitsProcessed: a.campaignWaitsProcessed + b.campaignWaitsProcessed,
    errors: [...a.errors, ...b.errors],
  };
}

function addSendSummaries(
  a: SendJobProcessSummary | null,
  b: SendJobProcessSummary | null
): SendJobProcessSummary | null {
  if (!a || !b) return b ?? a;
  return {
    jobsClaimed: a.jobsClaimed + b.jobsClaimed,
    jobsCompleted: a.jobsCompleted + b.jobsCompleted,
    recipientsProcessed: a.recipientsProcessed + b.recipientsProcessed,
    errors: [...a.errors, ...b.errors],
  };
}

async function drainWithinBudget(): Promise<BackgroundProcessSummary> {
  const deadline = Date.now() + DRAIN_BUDGET_MS;
  let pass = await processBackgroundWork();
  let total = pass;
  while (pass.ok && madeProgress(pass) && Date.now() < deadline) {
    pass = await processBackgroundWork();
    total = {
      ok: total.ok && pass.ok,
      taskSummary: addTaskSummaries(total.taskSummary, pass.taskSummary),
      taskError: pass.taskError ?? total.taskError,
      sendSummary: addSendSummaries(total.sendSummary, pass.sendSummary),
      sendError: pass.sendError ?? total.sendError,
    };
  }
  return total;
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
