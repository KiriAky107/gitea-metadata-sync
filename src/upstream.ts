// SPDX-License-Identifier: AGPL-3.0
// Extracted from RayLabsHQ/gitea-mirror src/lib/gitea.ts. See NOTICE.
// Modified 2026-12-22: isolated pure functions and exported the UTC day helper.


/**
 * Build the JSON body for a Gitea issue / PR-as-issue edit (PATCH .../issues/{index}).
 *
 * Deliberately excludes `labels`: Gitea's `EditIssueOption` has no `labels` field
 * (only `CreateIssueOption` does), so any `labels` key here is silently dropped —
 * the same class of bug as the release `title` mix-up (#334 sibling). Labels are
 * applied separately via the labels sub-resource (see buildGiteaIssueLabelsPayload).
 */
export function buildGiteaIssueEditPayload(opts: {
  title: string;
  /** Left out to keep the body the issue has. */
  body?: string;
  closed: boolean;
  /** Gitea milestone id to set, 0 to clear it, undefined to leave it alone. */
  milestone?: number;
}): { title: string; body?: string; state: "open" | "closed"; milestone?: number } {
  const payload: { title: string; body?: string; state: "open" | "closed"; milestone?: number } = {
    title: opts.title,
    state: opts.closed ? "closed" : "open",
  };
  if (opts.body !== undefined) payload.body = opts.body;
  if (opts.milestone !== undefined) payload.milestone = opts.milestone;
  return payload;
}


/**
 * Gitea milestone ids by title for the milestones that exist on GitHub, as
 * returned by mirrorGitRepoMilestonesToGitea. Milestones made in Gitea
 * alone are not in it.
 */
export type GiteaMilestoneIds = Map<string, number>;

/**
 * The Gitea milestone a mirrored issue or pull request should carry (#460):
 * the id of the milestone with the same title, 0 when the GitHub item has
 * none, or undefined when it cannot be told (milestones are not mirrored
 * for this repository, or this one is missing in Gitea). Undefined means
 * leave the Gitea side as it is.
 */
export function resolveGiteaMilestoneId(
  milestoneIds: GiteaMilestoneIds | undefined,
  githubMilestone: { title?: string | null } | null | undefined
): number | undefined {
  if (!milestoneIds) return undefined;
  const title = githubMilestone?.title;
  if (!title) return 0;
  const id = milestoneIds.get(title);
  return typeof id === "number" && id > 0 ? id : undefined;
}

/**
 * The milestone value to send when editing an existing Gitea issue: the
 * wanted id when it differs from what the issue carries, otherwise
 * undefined so the edit does not touch it (and Gitea writes no timeline
 * entry). A milestone made in Gitea alone is never cleared, only one that
 * mirrors a GitHub milestone.
 */
export function giteaMilestoneEdit(
  existingIssue: { milestone?: { id?: number } | null } | null | undefined,
  milestoneIds: GiteaMilestoneIds | undefined,
  githubMilestone: { title?: string | null } | null | undefined
): number | undefined {
  const wanted = resolveGiteaMilestoneId(milestoneIds, githubMilestone);
  if (wanted === undefined) return undefined;
  const current = existingIssue?.milestone?.id ?? 0;
  if (current === wanted) return undefined;
  if (wanted === 0 && ![...milestoneIds!.values()].includes(current)) return undefined;
  return wanted;
}

/**
 * Build the JSON body for the Gitea issue labels sub-resource
 * (PUT .../issues/{index}/labels), which replaces the full label set idempotently.
 */
export function buildGiteaIssueLabelsPayload(labelIds: number[]): { labels: number[] } {
  return { labels: labelIds ?? [] };
}


/**
 * Gitea treats a deadline in year 9999 as none, and its edit endpoint
 * ignores an empty `due_on`, so this is how a removed due date is cleared.
 */
const GITEA_NO_MILESTONE_DEADLINE = "9999-12-31T00:00:00Z";

/**
 * A milestone due date as a calendar day. Gitea moves an edited deadline
 * to the end of that day in its own time zone and reports it with that
 * offset, so the date part of what it returns is the day it holds. A year
 * of 9999 is how it stores no deadline.
 */
function giteaMilestoneDueDay(value: string | null | undefined): string | null {
  const day = /^(\d{4})-\d{2}-\d{2}/.exec(value ?? "");
  if (!day || Number(day[1]) >= 9999) return null;
  return day[0];
}

/** GitHub due dates are instants in UTC; the day is their UTC date. */
export function githubMilestoneDueDay(value: string | null | undefined): string | null {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

/**
 * The edit that brings an already mirrored Gitea milestone in line with
 * its GitHub milestone (state, due date, description), or null when they
 * already match.
 */
export function buildGiteaMilestoneEditPayload(
  gitea: { state?: string | null; due_on?: string | null; description?: string | null },
  github: { state?: string | null; due_on?: string | null; description?: string | null }
): { state?: string; due_on?: string; description?: string } | null {
  const edit: { state?: string; due_on?: string; description?: string } = {};
  const wantState = github.state === "closed" ? "closed" : "open";
  if ((gitea.state === "closed" ? "closed" : "open") !== wantState) edit.state = wantState;

  const wantDay = githubMilestoneDueDay(github.due_on);
  if (wantDay !== giteaMilestoneDueDay(gitea.due_on)) {
    // Noon UTC lands on the same day in any server time zone within 11
    // hours of UTC, which is the day Gitea then keeps.
    edit.due_on = wantDay ? `${wantDay}T12:00:00Z` : GITEA_NO_MILESTONE_DEADLINE;
  }

  const wantDescription = github.description ?? "";
  if ((gitea.description ?? "") !== wantDescription) edit.description = wantDescription;

  return Object.keys(edit).length > 0 ? edit : null;
}
