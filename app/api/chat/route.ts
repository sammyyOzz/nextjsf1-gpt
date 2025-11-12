import { NextResponse } from "next/server";
import OpenAI from "openai";
import { DataAPIClient } from "@datastax/astra-db-ts";

const openai = new OpenAI({ apiKey: process.env.OPEN_AI_KEY });
const client = new DataAPIClient(process.env.ASTRA_DB_APPLICATION_TOKEN!);
const db = client.db(process.env.ASTRA_DB_ENDPOINT!, {
  keyspace: process.env.ASTRA_DB_NAMESPACE!,
});
const collection = db.collection(process.env.ASTRA_DB_COLLECTION!);

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();
    const userMessage = messages[messages.length - 1].content;

    // 1️⃣ Create embedding for user query
    const embeddingResponse = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: userMessage,
    });
    const vector = embeddingResponse.data[0].embedding;

    // 2️⃣ Query AstraDB for similar chunks
    const results = await collection
      .find(
        {},
        {
          sort: { $vector: vector },
          limit: 3,
        }
      )
      .toArray();

    const context = results.map((doc: any) => doc.text).join("\n\n---\n\n");

    // 3️⃣ Build the conversation with context
    const systemMessage = {
      role: "system" as const,
      content: `You are a helpful assistant who answers questions about Formula 1.
        Use the following context from trusted Formula 1 sources to answer accurately.
        If the answer isn't in the context, say you don't know.

        Context:
        ${context}
      `,
    };

    // Combine system message with conversation history
    const conversationMessages = [systemMessage, ...messages];

    const stream = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: conversationMessages,
      stream: true,
    });

    // Create a ReadableStream to send chunks to the client
    const encoder = new TextEncoder();
    const readableStream = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            const content = chunk.choices[0]?.delta?.content || "";
            if (content) {
              controller.enqueue(encoder.encode(content));
            }
          }
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    return new Response(readableStream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Transfer-Encoding": "chunked",
      },
    });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json(
      { error: "Something went wrong", details: err.message },
      { status: 500 }
    );
  }
}