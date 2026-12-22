# Gitea Metadata Sync

Keep a Gitea copy of GitHub issues, labels, comments and milestones without
running another service. GitHub Actions runs the sync. Gitea's native pull
mirror continues to handle Git commits and branches.

**v0.1.0 preview** · GitHub → Gitea only. Use a dedicated destination with
Issues enabled. A run reads all source and destination pages and writes only
differences. It never deletes issues, comments, labels or milestones.

## Run it

Create a workflow in the **source** repository. The example pins the
preview implementation by commit. Review it before supplying secrets.

```yaml
name: Mirror metadata
on:
  workflow_dispatch:
  schedule:
    - cron: '17 * * * *'
permissions:
  issues: read
  contents: write
concurrency:
  group: gitea-metadata-sync
  cancel-in-progress: false
jobs:
  mirror:
    runs-on: ubuntu-latest
    steps:
      - uses: KiriAky107/gitea-metadata-sync@d8db3a1ecb455c64730fc0228692e281c2fbd558
        with:
          gitea-url: https://git.example.org
          gitea-repository: team/example
          gitea-token: ${{ secrets.GITEA_TOKEN }}
          # Optional GitHub Projects snapshot
          project-owner: example
          project-number: '1'
          project-token: ${{ secrets.PROJECT_READ_TOKEN }}
```

* Start with **Run workflow** on a disposable destination. Remove the three
  project inputs if you only need issue sync. No checkout step is required.
* Use an HTTPS Gitea URL reachable from the runner. Use a dedicated user with
  issue write access and repository read access. A private source requires a
  private destination by default. The Action does not create repositories or change
  pull schedules, Git remotes or mirror credentials.
* `github-token` defaults to the calling workflow's token. Use `issues: read`
  and `contents: write` for state commits. For stateless sync set
  `state-branch: ''`, omit project inputs and use `contents: read`.
* `sync-comments` defaults to `'true'`. Set it to `'false'` to avoid
  per-issue comment reads. Links to attachments stay on GitHub.
* Use one writer per destination. Keep the scheduled run even if you add
  issue events. Moving a project card can change a snapshot independently.
  Use trusted workflows and protect the state branch from untrusted writes.

### Intentionally public mirrors

Only if the metadata is meant for publication, set `publish-to` to the
exact URL formed by the base URL and destination owner/repository. This
publishes issue text, author names, comments, labels and milestones. A Git
pull mirror may also publish all branches, including the snapshot history.
Never enable this for confidential data. Changing the destination invalidates
the opt-in.

## Identity and retries

Source repository and object IDs are embedded in hidden Markdown comments.
Keep these markers intact. They let a rerun recover after a partial write,
even if the state commit failed. GitHub pull requests are excluded and
Gitea numbers can differ. Titles include the original issue number.
Milestones follow source IDs across renames. An unmanaged milestone with
a conflicting title stops the run. Start with an empty metadata destination
when migrating from a different mirror tool.

GitHub controls mirrored content, open/closed state and the full label set
on managed issues. Labels are matched by name and matching colors and
descriptions are updated. A label rename can leave the old definition behind.
Local assignees and unmarked comments are left alone. Native issue references
in copied Markdown are not rewritten. Use the mapping for cross-references.

## Projects and state

The Action creates an orphan branch called `mirror-data` in the **caller**
repository. Set `state-branch` to choose another dedicated name. An existing
unrecognized branch is rejected. Identical data produces no commit.
The branch has the same visibility as the repository. Its history retains
previous snapshots, including issues removed from the project later.

| File | Contents |
| --- | --- |
| `state/mapping.json` | GitHub issue numbers to Gitea issue numbers and GitHub milestone numbers to Gitea IDs |
| `projects/project.json` | Project header, Status options and active issue rows |
| `projects/BOARD.md` | Issues grouped by Status, including empty columns |
| `projects/ROADMAP.md` | Milestone groups and blockers, without invented dates |
| `projects/BACKLOG.md` | Table in project item order |

Snapshots require `gh` on PATH and a separate token with read access to
the project and the calling repository's issues. The project owner defaults
to the source owner. For private
user-owned projects, a classic token with only `read:project` may see
redacted rows. The classic `repo` scope is broad. Use it only if approved
for the calling repository. The Action aborts on active redacted items
to avoid replacing a valid snapshot with empty data. It resolves the
owner via `gh api graphql` and queries the Status single-select field,
filters out drafts, PRs, archived items and other repositories, and lists
up to 100 direct blockers per issue from the same repository. Only use
projects whose title, URL and Status names may be shared with the repository
audience. Private projects are rejected on public sources.

These are read-only summaries. Native Gitea board columns, view filters,
custom layouts, issue dependency writes, history deletion and two-way conflict
resolution are outside this preview. Disabling snapshots stops refreshes
and leaves the last files in place.

## Development

Use Node 24 for `npm test` (no install required). The composite Action runs
TypeScript directly with Bun. CI starts a disposable Gitea 1.27.2 instance,
checks the Action with the calling repository, and replays a fixture through
create, repeat, edit, close and reopen. The GraphQL schema check uses a
repository node ID and does not require a private project token. A local
CLI fixture tests snapshot rendering and status changes. These tests do not
read a live private project or publish a state branch.

## License

GNU AGPL v3. Portions of the reconciliation code come from
[RayLabsHQ/gitea-mirror](https://github.com/RayLabsHQ/gitea-mirror).
See [NOTICE](NOTICE) for provenance and [LICENSE](LICENSE) for the terms.
