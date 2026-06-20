const cron = require('node-cron');
const db = require('./db');

const jobs = new Map(); // sourceId -> cron task

function start(sourceId, cronExpr, scrapeSource, apiKey, onStatus) {
  stop(sourceId);
  if (!cron.validate(cronExpr)) throw new Error(`Invalid cron expression: ${cronExpr}`);
  const task = cron.schedule(cronExpr, async () => {
    try {
      await scrapeSource(sourceId, apiKey, onStatus);
    } catch (err) {
      onStatus?.(`Scheduled scrape failed for source ${sourceId}: ${err.message}`);
    }
  });
  jobs.set(sourceId, task);
  db.updateSourceSchedule(sourceId, cronExpr);
}

function stop(sourceId) {
  const existing = jobs.get(sourceId);
  if (existing) {
    existing.stop();
    jobs.delete(sourceId);
  }
}

function stopAll() {
  for (const [id] of jobs) stop(id);
}

function activeJobs() {
  return Array.from(jobs.keys());
}

module.exports = { start, stop, stopAll, activeJobs };
