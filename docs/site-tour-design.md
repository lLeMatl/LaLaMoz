# Site walkthrough design notes — 2026-12-02

## References consulted
- [1](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): modal dialog semantics, focus containment, Escape, accessible title and logical focus restoration.
- [2](https://atlassian.design/patterns/spotlight/): one visible target, short benefit-led messages, dismiss at every step, adaptive placement, and short sequences rather than overwhelming long tours.
- [3](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/): a conventional tooltip does not receive focus; interactive tour controls require a dialog pattern instead.

## Application here
- Keep the existing modal spotlight rather than labeling it `role=tooltip`.
- Offer a choice of four independent learning paths (4/3/3/3 steps).
  No route is changed before a path is chosen. Each path ends back at the picker;
  users need not traverse all thirteen steps. The existing once-per-browser
  invitation and explicit manual replay remain unchanged.
- Show one actionable, short explanation and one precise target per step.
  Page explanations target bottom navigation; the statistics explanation targets
  the STATS card itself. Do not execute data-writing operations in a tour.
- Keep a visible close control, Back/Next, section return, heading focus,
  keyboard containment and Escape. Restore focus to the trigger or main when
  the trigger was replaced during navigation.
- Retain adaptive measured placement, unclipped target highlight, reduced-motion
  support and no hidden content caused by disabled scrolling. Short viewports
  permit internal scrolling without visible scrollbar chrome.
- No pulsing attention animation was added: the user explicitly requested quieter
  motion. No external runtime package or vendor code was imported.

## Verified / outstanding
Automated browser checks cover all thirteen steps, exact target geometry and no
overlap at 320/390/1280 and 844x390, section boundaries, keyboard/Escape,
once-only/replay, and stopped readiness polling. Actual screen-reader speech and
physical mobile-browser behavior remain manual field checks, not certification.
