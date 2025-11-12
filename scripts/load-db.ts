import { Collection, DataAPIClient } from "@datastax/astra-db-ts";
import { PuppeteerWebBaseLoader } from "langchain/document_loaders/web/puppeteer";
import OpenAI from "openai";
import { RecursiveCharacterTextSplitter } from "langchain/text_splitter";
import "dotenv/config";

type SimilarityMetric = "dot_product" | "cosine" | "euclidean";

const {
  ASTRA_DB_NAMESPACE,
  ASTRA_DB_COLLECTION,
  ASTRA_DB_ENDPOINT,
  OPEN_AI_KEY,
  ASTRA_DB_APPLICATION_TOKEN,
} = process.env;

const openai = new OpenAI({ apiKey: OPEN_AI_KEY });

// Todo: add more links for scraping so there is more data to query
const f1Data = [
  "https://en.wikipedia.org/wiki/Formula_One",
  "https://www.formula1.com/",
  "https://www.espn.com/f1/",
];

const client = new DataAPIClient(ASTRA_DB_APPLICATION_TOKEN);
const db = client.db(ASTRA_DB_ENDPOINT, { keyspace: ASTRA_DB_NAMESPACE });

const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 512,
  chunkOverlap: 100,
});

const createCollection = async (similarityMetric: SimilarityMetric = "dot_product") => {
  try {
    const res = await db.createCollection(ASTRA_DB_COLLECTION, {
      vector: {
        dimension: 1536,
        metric: similarityMetric,
      },
    });
    console.log("Collection created:", res);
  } catch (err: any) {
    if (err.message?.includes("already exists")) {
      console.log("Collection already exists, continuing...");
    } else {
      console.error("Error creating collection:", err);
      throw err;
    }
  }
};

const scrapePage = async (url: string) => {
  const loader = new PuppeteerWebBaseLoader(url, {
    launchOptions: {
      headless: true,
    },
    gotoOptions: {
      waitUntil: "domcontentloaded",
    },
    evaluate: async (page) => {
      return await page.evaluate(() => document.body.innerText);
    },
  });

  const docs = await loader.load();
  return docs.map((d) => d.pageContent).join("\n");
};

const loadSampleData = async () => {
  const collection = await db.collection(ASTRA_DB_COLLECTION);

  for (const url of f1Data) {
    console.log(`Scraping: ${url}`);
    const content = await scrapePage(url);
    const chunks = await splitter.splitText(content);

    for (const chunk of chunks) {
      const embedding = await openai.embeddings.create({
        model: "text-embedding-3-small",
        input: chunk,
        encoding_format: "float",
      });

      const vector = embedding.data[0].embedding;

      await collection.insertOne({
        $vector: vector,
        text: chunk,
        source: url,
      });

      console.log(`Inserted chunk from ${url}`);
    }
  }

  console.log("✅ All data inserted successfully!");
};

(async () => {
  await createCollection();
  await loadSampleData();
})();
