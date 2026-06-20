const puppeteer = require('puppeteer');
const path = require('path');
const { app } = require('electron');
const Anthropic = require('@anthropic-ai/sdk');
const db = require('./db');

let browser = null;

async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  const profileDir = path.join(app.getPath('userData'), 'puppeteer-profile');
  browser = await puppeteer.launch({
    headless: true,
    userDataDir: profileDir,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
    defaultViewport: { width: 1280, height: 800 }
  });
  return browser;
}

async function getPageHTML(url) {
  const b = await getBrowser();
  const page = await b.newPage();
  try {
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
    await page.waitForTimeout(1500);
    const html = await page.content();
    return html;
  } finally {
    await page.close();
  }
}

// Ask Claude to generate an extraction schema from the page HTML
async function generateSchema(url, description, html, apiKey) {
  const client = new Anthropic({ apiKey });

  // Trim HTML to avoid token limit — send first 40k chars
  const trimmed = html.length > 40000 ? html.slice(0, 40000) + '\n...[truncated]' : html;

  const msg = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 2000,
    messages: [{
      role: 'user',
      content: `You are a web scraping expert. Given this page's HTML and a description of what to extract, generate a JSON extraction schema.

URL: ${url}
What to extract: ${description}

HTML:
${trimmed}

Return ONLY valid JSON in this exact format (no markdown, no explanation):
{
  "fields": [
    {
      "name": "field_name",
      "selector": "css selector",
      "type": "text|number|link|list",
      "multiple": true/false,
      "attribute": "optional attribute like href or src"
    }
  ],
  "pagination": {
    "enabled": false,
    "nextSelector": "css selector for next button or null"
  },
  "waitFor": "optional css selector to wait for before extracting"
}`
    }]
  });

  const text = msg.content[0].text.trim();
  return JSON.parse(text);
}

// Run extraction using a saved schema
async function runExtraction(url, schema, maxPages = 1) {
  const b = await getBrowser();
  const page = await b.newPage();
  try {
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

    if (schema.waitFor) {
      await page.waitForSelector(schema.waitFor, { timeout: 8000 }).catch(() => {});
    }
    await page.waitForTimeout(1000);

    const allResults = [];
    let pageNum = 0;

    while (pageNum < maxPages) {
      const rows = await extractPage(page, schema.fields);
      allResults.push(...rows);

      if (!schema.pagination?.enabled || !schema.pagination?.nextSelector || pageNum >= maxPages - 1) break;

      const nextBtn = await page.$(schema.pagination.nextSelector);
      if (!nextBtn) break;

      await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 15000 }).catch(() => {}),
        page.mouse.click(...await getBoundingCenter(nextBtn))
      ]);
      await page.waitForTimeout(1000);
      pageNum++;
    }

    return allResults;
  } finally {
    await page.close();
  }
}

async function getBoundingCenter(el) {
  const box = await el.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function extractPage(page, fields) {
  return page.evaluate((fields) => {
    function getVal(el, field) {
      if (!el) return null;
      if (field.attribute) return el.getAttribute(field.attribute);
      if (field.type === 'number') return parseFloat(el.textContent.replace(/[^0-9.-]/g, '')) || null;
      return el.textContent.trim();
    }

    // Find the "row" container — the field with multiple:true that has the most elements
    const multiFields = fields.filter(f => f.multiple);
    if (multiFields.length === 0) {
      // Single record extraction
      const record = {};
      for (const f of fields) {
        const el = document.querySelector(f.selector);
        record[f.name] = getVal(el, f);
      }
      return [record];
    }

    // Multi-row: use first multiple field to count rows
    const anchor = multiFields[0];
    const anchors = Array.from(document.querySelectorAll(anchor.selector));
    return anchors.map((_, i) => {
      const record = {};
      for (const f of fields) {
        if (f.multiple) {
          const els = document.querySelectorAll(f.selector);
          record[f.name] = getVal(els[i], f);
        } else {
          const el = document.querySelector(f.selector);
          record[f.name] = getVal(el, f);
        }
      }
      return record;
    });
  }, fields);
}

// Scrape a source: use saved schema or regenerate if empty/broken
async function scrapeSource(sourceId, apiKey, onStatus) {
  const source = db.getSource(sourceId);
  if (!source) throw new Error('Source not found');

  onStatus?.(`Fetching ${source.url}...`);

  let schema = source.schema ? JSON.parse(source.schema) : null;

  // No schema yet — generate one
  if (!schema) {
    onStatus?.('Fetching page HTML for schema generation...');
    const html = await getPageHTML(source.url);
    onStatus?.('Asking Claude to generate extraction schema...');
    schema = await generateSchema(source.url, source.description, html, apiKey);
    db.updateSourceSchema(sourceId, schema);
    onStatus?.('Schema generated and saved.');
  }

  onStatus?.('Running extraction...');
  let results;
  try {
    results = await runExtraction(source.url, schema);
  } catch (err) {
    // Extraction failed — try regenerating schema once
    onStatus?.('Extraction failed — regenerating schema...');
    const html = await getPageHTML(source.url);
    schema = await generateSchema(source.url, source.description, html, apiKey);
    db.updateSourceSchema(sourceId, schema);
    results = await runExtraction(source.url, schema);
  }

  db.saveSnapshot(sourceId, results);
  db.updateLastScraped(sourceId);
  onStatus?.(`Done — ${results.length} records extracted.`);
  return results;
}

async function closeBrowser() {
  if (browser) {
    await browser.close();
    browser = null;
  }
}

module.exports = { scrapeSource, generateSchema, getPageHTML, closeBrowser };
