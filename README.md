# SAT Practice

A React web app for SAT Math and Reading & Writing practice. Choose a section, a domain or the full section, and (for domain tests) a skill, then work through questions in a Bluebook-inspired test interface.

## Features

- **Adaptive test:** Two timed modules. Reading & Writing allows 71 seconds per question, and Math allows 95 seconds per question. Your first-module score adjusts the difficulty mix of the second. Tests can cover a single domain or all domains in a section.
- **Question review:** Finish a quiz and return to setup, then open a saved attempt in Score tracker. Review questions one at a time; correct answers and explanations stay hidden until requested.
- **Score tracker:** Review saved quiz results, accuracy, and question-by-question answers across attempts. Results are stored locally in the browser; no account is needed.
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

Quiz history is saved in browser IndexedDB on the current device and browser profile. Clearing browser data removes the saved history; the Score tracker also has an option to clear it.
