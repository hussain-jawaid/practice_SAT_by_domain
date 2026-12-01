# SAT Practice

A React web app for SAT Math and Reading & Writing practice. Choose a section, a domain or the full section, and (for domain tests) a skill, then work through questions in a Bluebook-inspired test interface.

## Features

- **Adaptive test:** Two timed modules. Your first-module score adjusts the difficulty mix of the second. Tests can cover a single domain or all domains in a section.
- **Question review:** View your score, filter missed questions, and revisit answers.
- Supports multiple-choice and student-produced Math responses.
- Includes 1,165 Math questions and 938 Reading & Writing questions.

## Run locally

```bash
npm install
npm run dev
```

Create a production build with `npm run build`, then preview it with `npm run preview`.

## Question data

- `public/data/catalog.json` — section, domain, skill, and difficulty counts
- `public/data/math/index.json` — Math question metadata and answer keys
- `public/data/math/*-questions.json` — Math question and choice images, split by domain
- `public/data/math/*-explanations.json` — Math explanation images, loaded during review
- `public/data/sat_reading_and_writing_database.json` — Reading & Writing questions and figures
