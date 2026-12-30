---
sidebar_position: 4
---

# Curriculum API

The Curriculum API exposes Basic 7–10 Science and SHS 1–3 General Science curriculum records. Basic 7–9 are sourced from NaCCA's published Science Common Core Programme (CCP). Basic 10 is retained from a NaCCA-authored February 2020 draft hosted by UniHub Ghana. NaCCA's currently published CCP PDF covers Basic 7–9, so Basic 10 is explicitly draft material. SHS 1–3 are sourced from NaCCA's General Science Curriculum.

Base URL: `https://api.ghana-api.dev/api/v1/education/curriculum`

## Endpoints

- `GET /` — curriculum entries, optionally filtered by `year`, `subject`, `strand`, `substrand`, `limit`, and `offset`
- `GET /summary` — curriculum summary and publication metadata
- `GET /content-standards` — compact, paginated content standards, with the same hierarchy filters
- `GET /content-standards/:id` — one content standard by its stable source ID, returning 404 when no ID matches
- `GET /strands` — all strands and substrands across the curriculum
- `GET /levels` — available levels: Basic 7, Basic 8, Basic 9, Basic 10, SHS 1, SHS 2, and SHS 3

Example:

```bash
curl "https://api.ghana-api.dev/api/v1/education/curriculum?year=SHS%201&subject=General%20Science"
curl "https://api.ghana-api.dev/api/v1/education/curriculum/content-standards?year=SHS%201&limit=20&offset=0"
curl "https://api.ghana-api.dev/api/v1/education/curriculum/content-standards/1.1.1.CS.1"
```

Scalar filters accept one value each. Repeated filters, invalid pagination values, and limits outside 1–100 return HTTP 400.

## Data provenance

The combined dataset includes Basic 7, Basic 8, Basic 9, Basic 10, SHS 1, SHS 2, and SHS 3. Source-specific publisher, publication date, source status, and PDF metadata are available in the `sources` field returned by `GET /summary`. The dataset retains source page values (`source_page` or `source_pdf_pages`) supplied by each extraction.

The NaCCA Science CCP (2020) PDF is published at [nacca.gov.gh](https://nacca.gov.gh/wp-content/uploads/2023/06/SCIENCE.pdf) and covers Basic 7–9. The Basic 10 draft is available at [UniHub Ghana](https://unihubgh.com/TLMs/Syllabus/SCIENCE-CCP-CURRICULUM-B7-B10_6881fcf89e83f.pdf). The SHS curriculum is published at [nacca.gov.gh](https://nacca.gov.gh/wp-content/uploads/2025/04/GENERAL-SCIENCE-Curriculum.pdf). Page references are physical PDF page numbers.
