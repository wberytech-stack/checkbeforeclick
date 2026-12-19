# Gate 021E: record of the 2026-12-19 web deploys

Date: 2026-12-19. Docs only. Branch `gate-021e-web-deploy-record`, from `master` at `732c9dc`. Draft PR into `master`.

The founder asked for this record on 2026-12-19 ("Record it"). It covers the web deploys of the redesign (#93) and the homepage example fix (#98). **This record authorizes nothing.**

## Summary

- **Live now:** `master` `732c9dc` (premium redesign, Gate 021B, Gate 021C files, Gate 021D) on revision `ca-cbc-azweb-cc-001--0000007`. Image `sha256:4c1597d562f196ebc0dbeb8088b495e3c2263b4c3eaf3625797c815e3ef0168f`, Healthy, 100% traffic.
- **The worker is unchanged:** still every 5 minutes on the `d43dc43` image. The Gate 021C worker deploy has not been run.
- **Every Azure command below was run by the founder as human operator** (AGENTS.md sections 8 and 20). Claude Code wrote the steps and made only public HTTPS GETs to `checkbeforeclick.com`. It ran no Azure command.

## Merges before the deploys

| PR | Merge commit | How |
| --- | --- | --- |
| #92 (post-cutover record) | `341f487` | Founder approval ("I approve merging PR #92 into master"); agent ran `gh pr merge 92 --merge --admin --match-head-commit 6680437…` |
| #93 (redesign and premium pass) | `07b411a` | Founder approval ("I approve merging PR #93 into master"); agent ran `gh pr merge 93 --merge --admin --match-head-commit c227110…`, after merging `master` into the branch to resolve a conflict in `.agents/claude-handoff.yaml` (`c227110`). GitHub then marked #91 merged, because its commits were part of #93 |
| #97 (Gate 021C worker throughput) | `6a7d946` | Founder approval ("I approve merging PR #97 into master"); agent marked it ready, then ran `gh pr merge 97 --merge --admin --match-head-commit 706be67…` |
| #98 (Gate 021D homepage example) | `732c9dc` | Merged at 09:47 under the founder's GitHub account, outside this session. It was prepared with ChatGPT; see "Process notes" |

## Log (all times UTC, 2026-12-19)

| Time | Who | Command or action | Result |
| --- | --- | --- | --- |
| 09:50 | Outside this session (see "Process notes") | ACR run `cx7` | Succeeded. Not deployed |
| about 10:10 | Founder | Clean worktree of `07b411a`; `git status --short` empty | Confirmed |
| about 10:11 | Founder | `az acr build` run from the main checkout instead of the clean copy | Refused before upload: "Unable to find 'Dockerfile.azure-web'". Nothing built |
| 10:12 | Founder | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:07b411a… .`, from the clean worktree, apparently in a second window | ACR run `cx8` Succeeded. Superseded by `cx9` with the same tag |
| 10:13 | Founder | The same build, in the walkthrough window | ACR run `cx9` Succeeded in 2m1s; digest `sha256:b42710d01bbe4d595139232df86a208a1bd2aa338d226f9edce55806783a749d` |
| before 10:17 | Founder | Approval: "I approve deploying master commit 07b411a, image only" | Recorded |
| 10:17:06 | Founder | `az containerapp update … --image …cbc-azure-web@sha256:b42710d0…` | Revision `--0000005` |
| **10:17:53** | Founder's account | `az containerapp update … --image …@sha256:aefa829f…` (the rollback command, run 47 seconds after the deploy) | Revision `--0000006`: **the site went back to the 2026-12-18 version.** Cause below |
| about 10:20 | Agent, public GETs | `/api/healthz`, `/azure`, `/azure/welcome` 200; `/_next/image`, `/api/scan` 404; `/api/azure/session` `{"authenticated":false}`; new design markers present | These checks caught the switch while it was still in progress, so they showed the new design. The founder's revision check likewise showed `b42710d0` |
| 10:2x | Founder | Signed-in scan on `/azure` | Completed |
| about 10:30 | Founder | Read-only `az containerapp show`: live image `aefa829f…` | The rollback was found. `revision list --all` and the activity log (`Microsoft.App/containerApps/write`, two operations from the founder's account at 10:17:06 and 10:17:53) confirmed the sequence. ChatGPT reported that it ran no update command |
| about 10:33 | Founder | Clean worktree of `732c9dc` (the current `master`, which includes #98); `git status --short` empty | Confirmed |
| 10:3x | Founder | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:732c9dcc89107ea039b47f5d2df33f44f3e27e22 .`, from the clean worktree | ACR run `cxa` Succeeded in 1m56s; digest `sha256:4c1597d562f196ebc0dbeb8088b495e3c2263b4c3eaf3625797c815e3ef0168f` |
| 10:37:43 | Founder | `az containerapp update -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001 --image "crcbcprodcc001.azurecr.io/cbc-azure-web@sha256:4c1597d5…168f"` | Revision `--0000007`. The founder ran the deploy first; the written approval followed (next row) |
| after 10:40 | Founder | Approval, in the founder's own words: "I approve deploying master commit 732c9dc, image only" | Recorded. It was given after the deploy ran, not before |
| about 10:39 | Agent, public GETs | Three checks a few seconds apart, then the six-path check | Every check showed the new design and the "Example only" card, with no "Dangerous — do not open" sample warning. `/api/healthz`, `/azure`, `/azure/welcome` 200; `/_next/image`, `/api/scan` 404; `/api/azure/session` 200 |
| about 10:40 | Founder | `az containerapp revision list` (active only), full table pasted | One active revision, `--0000007`, Healthy, 100%, image `4c1597d5…168f` |

## Cause of the 10:17:53 rollback

Claude Code's step 5 message put the deploy command and the rollback command next to each other, and both were run. No other identity changed the app: the activity log shows only the two operations, both from the founder's account. From now on a rollback command is given only when one is needed, never alongside a deploy command.

## Process notes

- **Two assistants prepared web deploys at the same time.** ChatGPT prepared #98 and an image (it reports digest `c2f44ad1…`, not deployed). Claude Code was walking the founder through `07b411a`. As a result `master` moved during the walkthrough, and the first deploy (`07b411a`) did not include #98. At Claude Code's suggestion, the founder paused ChatGPT for the second deploy. Suggested practice: one assistant drives each deploy, and the other only reviews.
- **Section 6.3 / 8 (founder to review):** #98 was merged, and runs `cx7` and possibly `c2f44ad1…` were built, outside this session. If an assistant performed either, that is outside its role under AGENTS.md sections 3, 6.3 and 20. Not investigated here.

## Rollback

- **Last version confirmed before today:** `sha256:aefa829f499b91321248aed796d041c7960c9757a1a80868f5689d6852283c95` (2026-12-18, `bb2c7b2`).
- **Also known to work:** `sha256:b42710d0…749d` (`07b411a`, without #98).
- **Template caveat (unchanged since 020P):** the last template deployment still records `f29b2536…`. Any future template deployment must pass the live digest as `webImageSha256`.

## Unused images in `crcbcprodcc001`

`cx7`, `cx8` and the image ChatGPT reports as `c2f44ad1…` were never deployed. Cleaning them up is optional and founder-only.

## Not done

- **The written approval for `732c9dc`:** given after the deploy (see the log). Next time, the approval should come first.
- **A signed-in scan on `--0000007`:** not reported yet. The scan at 10:2x ran on the 18 December image, because it came after the 10:17:53 rollback.
- **The worker deploy (Gate 021C):** not started.
- **Clean-up:** the worktree `cbc-deploy-732c9dc`, and the empty folder `cbc-deploy-07b411a` (locked by an open window), are the founder's to remove.
