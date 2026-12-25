# System / Shadow presentation

The palette is inspired by the fictional System/Shadow aesthetic, not an official
licensed colour specification. Shared entry/dashboard stylesheet:
`assets/css/system-shadow.css`. Prior quiet-light rules remain in calm-controls.css.

- Main navy #090F1A; cards #121C2B; inputs #0D1522.
- Text #E6EDF7; supporting text #A8B6CA.
- System blue #7CC7EE; shadow violet #A99BE8.
- Reward gold #DFC184; success #8AC8AC; danger #E9959E.
- Decorative card border #304158; interactive border #63829E.

Bright colours are localized to state/action, not spread over whole forms. Normal
nutrition values are neutral; warning state keeps a distinct colour. Focus outlines
are kept separate from emitted light/glow. Saved accent choices and corner values
are not reset. Existing blue/gold accent options are softened consistently.

Research informing, not proving, this design:
- https://www.annualreviews.org/content/journals/10.1146/annurev-psych-010213-115035
  Context and limitations of applied colour psychology.
- https://pubmed.ncbi.nlm.nih.gov/28612080/
  Hue, saturation and brightness interact; a colour name alone is not a guarantee
  of calmness or motivation. Laboratory stimuli are not product-retention trials.
- https://www.psychologicalscience.org/journals/psychological-science/0956797620948810/
  Shared associations and cultural/linguistic variation, not proof of behaviour.
- https://www.w3.org/TR/WCAG22/
  Explicit contrast and non-colour cues matter more than aesthetic claims.

Tests cover defined opaque palette contrast pairs and real responsive geometry,
computed default tokens, keyboard outline and quiet hover. No claim that every
legacy colour combination is audited, nor that retention is improved. Validate
with users, including Persian readers, and actual mobile screens before drawing
psychological or behavioural conclusions.
