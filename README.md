<<<<<<< HEAD
# SAT Practice

A React app for SAT Math and Reading & Writing practice, organized by domain and skill.

## Run locally

```bash
npm install
npm run dev
```

Create a production build with `npm run build`.

## Question data

The public data files contain 1,165 Math questions and 938 Reading & Writing questions. Reading & Writing questions load when a practice set starts. Math question details and question images are split by domain; explanations load when the results screen opens to avoid loading all image data up front.

- `public/data/catalog.json`: section, domain, skill, and difficulty counts
- `public/data/math/index.json`: Math question metadata and answer keys
- `public/data/math/*-questions.json`: Math question and choice images by domain
- `public/data/math/*-explanations.json`: Math explanation images by domain
- `public/data/sat_reading_and_writing_database.json`: Reading & Writing bank
=======
# practice_SAT_by_domain
>>>>>>> 96527811b4a788669b11f177ad8dc2323f00a0a4
