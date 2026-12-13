import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import type { ArtifactRecord, ContextSummaryRecord, EvidenceRecord, RegistryDocument, WorkItemRef } from '@ai-atomic-framework/core';
import type { CapabilityResult, ContextBudgetEvaluationInput, ContextBudgetEvaluationResult, ContextBudgetPolicy, GovernanceLayout } from '@ai-atomic-framework/plugin-sdk';
export { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync, writeSync, path };
export declare function createAbsoluteLayout(repositoryRoot: string, layout: GovernanceLayout): {
    taskStorePath: string;
    lockStorePath: string;
    documentIndexPath: string;
    shardStorePath: string;
    stateStorePath: string;
    artifactStorePath: string;
    logStorePath: string;
    runReportStorePath: string;
    ruleGuardPath: string;
    evidenceStorePath: string;
    registryStorePath: string;
    contextBudgetStorePath: string;
    contextSummaryStorePath: string;
};
export declare function capabilityResult(text: string, artifacts?: readonly ArtifactRecord[], evidence?: readonly EvidenceRecord[]): CapabilityResult;
export declare function resolveRepoPath(repositoryRoot: string, filePath: string): string;
export declare function relativePathFrom(repositoryRoot: string, filePath: string): string;
export declare function normalizeRelativePath(filePath: string): string;
export declare function assertCanonicalShardInput(filePath: string): void;
export declare function assertGeneratedKnowledgeCacheOutput(filePath: string): void;
export declare function isInsideRelativeRoot(filePath: string, root: string): boolean;
export declare function writeJsonFile(filePath: string, value: unknown): void;
export declare function readJsonFile(filePath: string): any;
export declare function readUnknownFile(filePath: string): unknown;
export declare function writeUnknownFile(filePath: string, value: unknown): void;
export declare function writeContentFile(filePath: string, content: string | Uint8Array): void;
export declare function withJsonExtension(name: string): string;
export declare function appendManifestRecord(filePath: string, record: ArtifactRecord): void;
export declare function readManifestRecords(filePath: string): ArtifactRecord[];
export declare function readDocumentIndex(documentIndexPath: string): Array<{
    documentId: string;
    path: string;
    metadata: Readonly<Record<string, unknown>>;
}>;
export declare function readEvidenceDocument(filePath: string): {
    wrapper: Record<string, unknown> | null;
    evidence: EvidenceRecord[];
};
export declare function isEvidenceRecord(value: unknown): value is EvidenceRecord;
export declare function normalizeWorkItem(value: unknown): WorkItemRef | null;
export declare function listFilesRecursive(directoryPath: string): string[];
export declare function createEmptyRegistry(timestamp: string): RegistryDocument;
export declare function createDefaultContextBudgetPolicy(timestamp: string): ContextBudgetPolicy;
export declare function evaluateContextBudget(policy: ContextBudgetPolicy, input: ContextBudgetEvaluationInput, generatedAt: string): Omit<ContextBudgetEvaluationResult, 'policyId' | 'budgetId' | 'reportPath' | 'summaryPath'>;
export declare function createContextBudgetSummary(policy: ContextBudgetPolicy, input: ContextBudgetEvaluationInput, evaluation: Pick<ContextBudgetEvaluationResult, 'decision' | 'estimatedTokens' | 'inlineArtifacts' | 'reason'>): string;
export declare function renderContextSummaryMarkdown(summary: ContextSummaryRecord): string;
export declare function isReleasedLockRecord(value: Record<string, unknown>): boolean;
export type LockLeaseState = 'live' | 'expired' | 'unknown';
/**
 * Single shared predicate for lock lease expiry (INV-ATM-009): a lock whose
 * heartbeatAt + ttlSeconds is in the past is expired.  Records without a
 * parseable lease are 'unknown' and stay conservatively occupying.
 */
export declare function classifyLockLease(existing: Record<string, unknown> | null, nowMs: number): {
    state: LockLeaseState;
    expiredAt: null;
    expiredForSeconds: null;
} | {
    state: LockLeaseState;
    expiredAt: string;
    expiredForSeconds: number;
};
export declare function createLockConflictError(workItemId: string, existing: Record<string, unknown> | null, nowMs?: number): Error;
export declare function extractFsErrorCode(error: unknown): string | null;
export declare function sanitizeBudgetFileId(budgetId: string): string;
export declare function materializeEvidenceVersionMetadata(evidence: EvidenceRecord, wrapper: Record<string, unknown> | null): EvidenceRecord;
export declare function createEvidenceDocument(wrapper: Record<string, unknown> | null, nextEvidence: EvidenceRecord[]): unknown;
