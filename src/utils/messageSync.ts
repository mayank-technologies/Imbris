import { Message } from "../types";

export function getSortableMessageTime(m: Message): number {
  const epochMatch = m.id?.match(/\d{13,}/);
  const idEpoch = epochMatch ? Number(epochMatch[0]) : NaN;
  const parsed = m.timestamp ? Date.parse(m.timestamp) : NaN;

  if (!Number.isNaN(parsed) && !Number.isNaN(idEpoch)) {
    // If server/DB rounded or skewed the timestamp slightly relative to the client ms ID,
    // use the higher-precision client ms ID so user/assistant turns never invert.
    if (Math.abs(parsed - idEpoch) < 10_000) {
      return idEpoch;
    }
    return parsed;
  }
  if (!Number.isNaN(parsed)) return parsed;
  if (!Number.isNaN(idEpoch)) return idEpoch;
  return 0;
}

export function sortMessagesChronologically(items: Message[]): Message[] {
  if (!Array.isArray(items) || items.length <= 1) return items;
  const origIdx = new Map<string, number>();
  items.forEach((m, idx) => origIdx.set(m.id, idx));
  return [...items].sort((a, b) => {
    const timeDiff = getSortableMessageTime(a) - getSortableMessageTime(b);
    if (timeDiff !== 0) return timeDiff;
    if (a.role !== b.role) return a.role === "user" ? -1 : 1;
    return (origIdx.get(a.id) ?? 0) - (origIdx.get(b.id) ?? 0);
  });
}

export function mergeSingleMessageNonDestructively(
  localMsg: Message | undefined,
  remoteMsg: Message
): Message {
  if (!localMsg) return remoteMsg;
  const pickNonEmptyArray = <T,>(a?: T[], b?: T[]): T[] | undefined =>
    Array.isArray(a) && a.length > 0
      ? a
      : Array.isArray(b) && b.length > 0
      ? b
      : undefined;

  const remoteContent = (remoteMsg.content || "").trim();
  const localContent = (localMsg.content || "").trim();
  const resolvedContent =
    remoteContent.length >= localContent.length ? remoteMsg.content : localMsg.content;

  const localParsed = localMsg.timestamp ? Date.parse(localMsg.timestamp) : NaN;
  const remoteParsed = remoteMsg.timestamp ? Date.parse(remoteMsg.timestamp) : NaN;
  const resolvedTimestamp = !Number.isNaN(localParsed)
    ? localMsg.timestamp
    : !Number.isNaN(remoteParsed)
    ? remoteMsg.timestamp
    : localMsg.timestamp || remoteMsg.timestamp;

  return {
    ...localMsg,
    ...remoteMsg,
    content: resolvedContent,
    timestamp: resolvedTimestamp,
    engineId: remoteMsg.engineId || localMsg.engineId,
    providerUsed: remoteMsg.providerUsed || localMsg.providerUsed,
    modelUsed: remoteMsg.modelUsed || localMsg.modelUsed,
    fallbackUsed: remoteMsg.fallbackUsed ?? localMsg.fallbackUsed,
    fallbackFrom: remoteMsg.fallbackFrom || localMsg.fallbackFrom,
    durationMs: remoteMsg.durationMs ?? localMsg.durationMs,
    grounded: remoteMsg.grounded ?? localMsg.grounded,
    groundingUnavailableReason:
      remoteMsg.groundingUnavailableReason || localMsg.groundingUnavailableReason,
    usage: remoteMsg.usage || localMsg.usage,
    sources: pickNonEmptyArray(remoteMsg.sources, localMsg.sources),
    followUpQuestions: pickNonEmptyArray(
      remoteMsg.followUpQuestions,
      localMsg.followUpQuestions
    ),
    factCheck: remoteMsg.factCheck || localMsg.factCheck,
    researchReport: remoteMsg.researchReport || localMsg.researchReport,
    quiz: remoteMsg.quiz || localMsg.quiz,
    videoGeneration:
      localMsg.videoGeneration?.videoUrl
        ? localMsg.videoGeneration
        : remoteMsg.videoGeneration || localMsg.videoGeneration,
    attachment: remoteMsg.attachment || localMsg.attachment,
    reaction: remoteMsg.reaction ?? localMsg.reaction,
  };
}

export function mergeAndSortMessages(localMsgs: Message[], remoteMsgs: Message[]): Message[] {
  const localIndexMap = new Map<string, number>();
  localMsgs.forEach((m, idx) => localIndexMap.set(m.id, idx));

  const mergedMap = new Map<string, Message>();
  localMsgs.forEach((m) => mergedMap.set(m.id, m));
  remoteMsgs.forEach((rm) => {
    const existing = mergedMap.get(rm.id);
    mergedMap.set(rm.id, mergeSingleMessageNonDestructively(existing, rm));
  });

  const combined = Array.from(mergedMap.values());
  combined.sort((a, b) => {
    const timeDiff = getSortableMessageTime(a) - getSortableMessageTime(b);
    if (timeDiff !== 0) return timeDiff;
    if (a.role !== b.role) return a.role === "user" ? -1 : 1;
    const idxA = localIndexMap.get(a.id);
    const idxB = localIndexMap.get(b.id);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    return 0;
  });
  return combined;
}

/**
 * Deduplicate items by `id`, preserving first-seen order while keeping the latest entry
 * if duplicates exist (prevents React duplicate-key warnings from stale or racing sync state).
 */
export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  if (!Array.isArray(items) || items.length <= 1) return items;
  const indexById = new Map<string, number>();
  const result: T[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== "string") continue;
    const existingIdx = indexById.get(item.id);
    if (existingIdx !== undefined) {
      result[existingIdx] = item;
    } else {
      indexById.set(item.id, result.length);
      result.push(item);
    }
  }
  return result;
}

