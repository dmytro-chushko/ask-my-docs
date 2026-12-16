import 'dotenv/config';

import { prisma } from '../src/shared/db/prisma';
import { generateGroundedAnswer } from '../src/shared/rag/generate';

function looksLikeDontKnow(answer: string): boolean {
  const normalized = answer.toLowerCase();

  return (
    normalized.includes('do not know') ||
    normalized.includes("don't know") ||
    normalized.includes('do not have') ||
    normalized.includes("don't have") ||
    normalized.includes('does not contain') ||
    normalized.includes("doesn't contain") ||
    normalized.includes('not enough information') ||
    normalized.includes('no information') ||
    normalized.includes('any information') ||
    normalized.includes('could not find') ||
    normalized.includes('cannot find') ||
    normalized.includes("can't find") ||
    normalized.includes('not mentioned') ||
    normalized.includes('not in the') ||
    normalized.includes('provided documents') ||
    normalized.includes('based on the provided')
  );
}

async function main() {
  const document = await prisma.document.findFirst({
    where: { status: 'ready' },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      userId: true,
      title: true,
      _count: { select: { chunks: true } },
    },
  });

  if (!document || document._count.chunks < 1) {
    throw new Error('No ready document with chunks. Ingest a PDF first.');
  }

  // console.log('documentId:', document.id);
  // console.log('title:', document.title);

  const inDomain = await generateGroundedAnswer({
    userId: document.userId,
    documentId: document.id,
    question: 'What is the vacation or holiday entitlement for employees?',
  });

  // console.log('inDomain:', {
  //   answer: inDomain.answer,
  //   citationCount: inDomain.citations.length,
  //   firstCitation: inDomain.citations[0]
  //     ? {
  //         documentId: inDomain.citations[0].documentId,
  //         title: inDomain.citations[0].title,
  //         snippet: inDomain.citations[0].snippet.slice(0, 100),
  //       }
  //     : null,
  // });

  const inDomainOk =
    inDomain.answer.trim().length > 0 &&
    inDomain.citations.length >= 1 &&
    inDomain.citations.every(
      (citation) =>
        citation.documentId === document.id &&
        citation.chunkId.trim().length > 0 &&
        citation.snippet.trim().length > 0,
    );

  if (!inDomainOk) {
    console.error('in-domain path failed');
    process.exit(1);
  }

  const offTopic = await generateGroundedAnswer({
    userId: document.userId,
    documentId: document.id,
    question: 'What is the capital of Mars and who is the current emperor?',
  });

  // console.log('offTopic:', {
  //   answer: offTopic.answer,
  //   citationCount: offTopic.citations.length,
  //   dontKnow: looksLikeDontKnow(offTopic.answer),
  // });

  // Citations may still list retrieved neighbors; they must not be invented ids.
  const citationsFromRetrieved = offTopic.citations.every((citation) =>
    offTopic.retrieved.some((hit) => hit.chunkId === citation.chunkId),
  );

  const offTopicOk =
    offTopic.answer.trim().length > 0 &&
    looksLikeDontKnow(offTopic.answer) &&
    citationsFromRetrieved;

  // console.log('ok:', inDomainOk && offTopicOk);

  if (!offTopicOk) {
    console.error('off-topic grounded path failed');
    process.exit(1);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
