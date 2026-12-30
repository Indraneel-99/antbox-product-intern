// Leave SUBMIT_URL as '/api/responses' when running the bundled Node + SQLite server.
// If deploying apps/survey/public statically (e.g. GitHub Pages), paste your Google Apps Script Web App URL here.
window.SURVEY_CONFIG = {
  SUBMIT_URL: '/api/responses',
  RESULTS_URL: '/api/results',
  CSV_URL: '/api/export.csv',
  JSON_URL: '/api/export.json',
};
