# Editor gutter sample

This intentionally long line wraps when the editor is narrow. It contains a café, an emoji 🧭, and enough ordinary prose to make more than one visual continuation at a typical narrow pane width. Keep reading past the first screen row to see that the gutter prints only one number for this physical Markdown line.
This soft Markdown continuation begins on its own source line.

- Outer item
  - Nested item

```tsx
const label = "Café 🧭";
export const Example = () => <section aria-label="A deliberately long snippet line that wraps on a narrow rendered pane without earning another snippet number">{label}</section>;
```

```mermaid
flowchart LR
  Draft --> Review
```

## After the diagram

```math
E = mc^2
```

```unknown-markwriter-language
literal <source> & café
```

```mermaid
flowchart LR
  Draft --> [
```

The final text follows both fallback blocks.
