# fgarrefrutos.com

Source of my academic website, [fgarrefrutos.com](https://fgarrefrutos.com), and of my CV.

Everything on the site comes from a few YAML files in [`data/`](data/): papers, CV entries and the places on the journey map. Each render turns them into the home page, one page per paper, the web CV and the PDF CVs (full and short, light and dark). Adding a paper means adding one block to `data/papers.yml`, and nothing else.

## How it is built

- A [Quarto](https://quarto.org) website: `_quarto.yml`, `index.qmd` and `theme.scss`.
- Node scripts in [`scripts/`](scripts/) that run before and after each render. They read `data/*.yml` and write the paper pages, the CV sources, the social cards and the sitemap.
- A custom Typst format, [`cv/_extensions/fgf-cv`](cv/_extensions/fgf-cv/), for the PDF CVs.
- A GitHub Actions workflow, [`publish.yml`](.github/workflows/publish.yml), that renders the site with Quarto 1.7 and publishes it to GitHub Pages on every push to `main`.

## Editing

[`data/README.md`](data/README.md) explains how to add a paper, a talk or a CV entry. To work on it locally you need Quarto 1.7 and Node 18 or newer:

```bash
quarto preview
```

## Reuse

If something here is useful for your own site, feel free to borrow the ideas or the code. The texts, photos and logos are mine, so please don't reuse those.
