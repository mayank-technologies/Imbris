import assert from "node:assert/strict";
import { Message } from "../src/types";
import {
  getSortableMessageTime,
  mergeAndSortMessages,
  mergeSingleMessageNonDestructively,
} from "../src/utils/messageSync";

function run() {
  // 1. followUpQuestions & rich metadata must survive remote Supabase poll rows that lack those columns
  const localUser: Message = {
    id: "usr-1765600000000",
    role: "user",
    content: "What is quantum entanglement?",
    timestamp: "2026-12-13T10:00:00.000Z",
  };
  const localAst: Message = {
    id: "ast-1765600000001",
    role: "assistant",
    content: "Quantum entanglement is a physical phenomenon...",
    timestamp: "2026-12-13T10:00:00.001Z",
    engineId: "core",
    providerUsed: "gemini",
    modelUsed: "gemini-2.5-flash",
    grounded: true,
    sources: [{ title: "Wikipedia", uri: "https://en.wikipedia.org/wiki/Quantum_entanglement" }],
    followUpQuestions: [
      "How does Bell's theorem test entanglement?",
      "Can entanglement transmit information faster than light?",
      "How is entanglement used in quantum computing?",
    ],
  };

  // Simulated Supabase remote fetch returning out-of-order rows without followUpQuestions/providerUsed/sources
  const remoteAst: Message = {
    id: "ast-1765600000001",
    role: "assistant",
    content: "Quantum entanglement is a physical phenomenon...",
    timestamp: "2026-12-13T10:00:00.001Z",
    engineId: "core",
    followUpQuestions: undefined,
    sources: [],
  };
  const remoteUser: Message = {
    id: "usr-1765600000000",
    role: "user",
    content: "What is quantum entanglement?",
    timestamp: "2026-12-13T10:00:00.000Z",
  };

  const merged = mergeAndSortMessages([localUser, localAst], [remoteAst, remoteUser]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, localUser.id, "User message must remain first");
  assert.equal(merged[1].id, localAst.id, "Assistant message must remain second");
  assert.deepEqual(
    merged[1].followUpQuestions,
    localAst.followUpQuestions,
    "followUpQuestions must NOT be stripped by remote sync"
  );
  assert.deepEqual(merged[1].sources, localAst.sources, "sources must NOT be stripped by empty array");
  assert.equal(merged[1].providerUsed, "gemini");
  assert.equal(merged[1].modelUsed, "gemini-2.5-flash");
  assert.equal(merged[1].grounded, true);

  // 2. When remote arrives with ONLY assistant first (before user row finishes syncing), order stays user -> assistant
  const onlyRemoteAstFirst = mergeAndSortMessages([localUser, localAst], [remoteAst]);
  assert.equal(onlyRemoteAstFirst[0].role, "user");
  assert.equal(onlyRemoteAstFirst[1].role, "assistant");

  // 3. Even if timestamps are legacy non-ISO strings like "03:48 PM", ID epoch ordering keeps user before assistant
  const legacyUsr: Message = {
    id: "usr-1765600001000",
    role: "user",
    content: "Hello",
    timestamp: "03:48 PM",
  };
  const legacyAst: Message = {
    id: "ast-1765600001500",
    role: "assistant",
    content: "Hi there!",
    timestamp: "03:48 PM",
  };
  const legacyMerged = mergeAndSortMessages([], [legacyAst, legacyUsr]);
  assert.equal(legacyMerged[0].id, legacyUsr.id);
  assert.equal(legacyMerged[1].id, legacyAst.id);
  assert.ok(getSortableMessageTime(legacyUsr) < getSortableMessageTime(legacyAst));

  // 4. Local longer content isn't overwritten by shorter/empty remote content
  const partialMerged = mergeSingleMessageNonDestructively(localAst, {
    ...remoteAst,
    content: "",
  });
  assert.equal(partialMerged.content, localAst.content);

  console.log("✅ syncOrder.verify.ts: All message sync & ordering assertions passed!");
}

run();
