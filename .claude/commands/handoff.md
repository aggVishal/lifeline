---
description: Write a session handoff file so the next conversation can continue from here
---
Write (overwrite) `.claude/HANDOFF.md` in the repo root, under ~60 lines:

## Goal
What we're trying to achieve overall.
## Done this session
Bullets of actions taken and files changed. Reference commits/branches instead of describing code.
## Decisions & reasons
Key choices made and why. Include approaches tried and rejected.
## Current state
What works, what's broken, any failing tests or errors (exact message).
## Next steps
Ordered list of what to do next.
## Gotchas
Non-obvious things the next session must know.

Don't include code that's already in the repo. Then reply with "Handoff written."