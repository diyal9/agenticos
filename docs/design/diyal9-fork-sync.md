# diyal9 fork synchronization

This checkout uses `origin` for `diyal9/agenticos` and `upstream` for
`vstorm-co/agenticos`. The Chinese localization is saved on
`origin/codex/web-simplified-chinese`. New product work starts on a separate
feature branch so the localization remains recoverable.

Before synchronizing, save all work in a commit on the current branch and push
it to `origin`. Check `git status -sb` and confirm it has no pending files.

```powershell
git fetch upstream main
git fetch origin main
git switch main
git merge --ff-only upstream/main
git push origin main
```

If `main` has fork-only commits, `--ff-only` stops without changing it. Review
the branch history and merge upstream in a new integration branch instead of
overwriting either history.

To bring upstream changes into a feature branch, first push the branch as a
recovery point, then merge the updated fork main. Resolve conflicts in the
working tree, run the focused checks, commit the merge, and push again.

```powershell
git switch <feature-branch>
git push -u origin <feature-branch>
git fetch origin main
git merge origin/main
# Resolve conflicts and run focused checks.
git push origin <feature-branch>
```

The current feature branch is based on the saved Chinese localization branch.
Upstream main has moved ahead since that base. Integrate those changes when the
feature is ready for review. Never use `reset --hard` or a forced push to sync
the fork.
