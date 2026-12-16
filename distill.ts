// OpenCode V2 distill plugin.
//
// Reads session history, asks a model for repeated multi-step workflows, and
// proposes skills, commands, or subagents. Nothing is written until the user
// runs `/distill apply <n>`, and an existing artifact is never overwritten.
//
// Distill analyzes the current session by default and any session ids the user
// names.
//
// The host provides @opencode/plugin at runtime, so this file uses
// Plugin.define.

import { mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { Plugin } from "@opencode/plugin"

const VERSION = "2026.12.0"

type Kind = "skill" | "command" | "agent"

interface Candidate {
  kind: Kind
  name: string
  purpose: string
  steps: string[]
  confidence: "high" | "medium" | "low"
}

const CAP = 60000
const KINDS: Kind[] = ["skill", "command", "agent"]
const CONFIDENCES = ["high", "medium", "low"]

function outputRoot(): string {
  if (process.env.DISTILL_ROOT) return process.env.DISTILL_ROOT
  const base = process.env.XDG_CONFIG_HOME || (process.env.HOME ? `${process.env.HOME}/.config` : undefined)
  return base ? `${base}/opencode` : ".opencode"
}

function parseModelRef(ref: string | undefined): { providerID: string; id: string } | undefined {
  if (!ref) return undefined
  const cleaned = ref.trim()
  const slash = cleaned.indexOf("/")
  if (slash < 1 || slash === cleaned.length - 1) return undefined
  return { providerID: cleaned.slice(0, slash), id: cleaned.slice(slash + 1) }
}

function candidatePrompt(transcript: string): string {
  return [
    "Find repeated multi-step workflows in the session transcript below.",
    "A candidate must appear at least twice, or be a clearly reusable procedure.",
    "Return a JSON array and nothing else. Each item is:",
    '{"kind":"skill|command|agent","name":"kebab-case","purpose":"one sentence","steps":["..."],"confidence":"high|medium|low"}',
    "Prefer high-confidence, concrete workflows. If there are none, return [].",
    "",
    transcript,
  ].join("\n")
}

function isArray(text: string): boolean {
  try {
    return Array.isArray(JSON.parse(text))
  } catch {
    return false
  }
}

// Every balanced bracket pair at depth zero, ignoring brackets inside strings.
function scanArrays(text: string): string[] {
  const found: string[] = []
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === "[") {
      if (depth === 0) start = index
      depth += 1
    } else if (char === "]" && depth > 0) {
      depth -= 1
      if (depth === 0 && start !== -1) {
        found.push(text.slice(start, index + 1))
        start = -1
      }
    }
  }
  return found
}

function extractJson(raw: string): string | undefined {
  // A fenced block is used only when it actually parses, so a non-JSON fence
  // does not shadow a real array elsewhere in the text.
  const fences = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1].trim())
  for (const fence of fences) if (isArray(fence)) return fence
  for (const candidate of scanArrays(raw)) if (isArray(candidate)) return candidate
  return undefined
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/

function parseCandidates(text: unknown): Candidate[] {
  const raw = typeof text === "string" ? text : ""
  const json = extractJson(raw)
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => item && typeof item === "object")
      .map((item: any) => ({
        kind: KINDS.includes(item.kind) ? item.kind : ("skill" as Kind),
        name: typeof item.name === "string" ? item.name.trim() : "",
        purpose: typeof item.purpose === "string" ? item.purpose.trim() : "",
        steps: Array.isArray(item.steps) ? item.steps.filter((step: unknown) => typeof step === "string") : [],
        confidence: CONFIDENCES.includes(item.confidence) ? item.confidence : ("medium" as Candidate["confidence"]),
      }))
      // A name becomes a path segment and a frontmatter value, so only a safe
      // kebab-case name is accepted. This blocks path traversal and colons.
      .filter((candidate) => candidate.name && candidate.purpose && NAME_PATTERN.test(candidate.name))
  } catch {
    return []
  }
}

async function gatherTranscript(ctx: any, sessionIDs: string[]): Promise<string> {
  const parts: string[] = []
  let used = 0
  for (const sessionID of sessionIDs) {
    const messages = await ctx.session.context({ sessionID }).catch(() => [])
    const list: any[] = Array.isArray(messages) ? messages : (messages?.data ?? [])
    const lines: string[] = []
    for (const message of list) {
      if (message?.type === "user") lines.push(`USER: ${message.text ?? ""}`)
      else if (message?.type === "assistant") {
        const content: any[] = Array.isArray(message.content) ? message.content : []
        const text = content
          .filter((part) => part?.type === "text")
          .map((part) => part.text ?? "")
          .join(" ")
        lines.push(`ASSISTANT: ${text}`)
      }
    }
    const block = `## Session ${sessionID}\n${lines.join("\n")}`
    if (used + block.length > CAP) {
      const room = CAP - used
      if (room > 0) parts.push(block.slice(0, room))
      break
    }
    parts.push(block)
    used += block.length
  }
  return parts.join("\n\n").slice(0, CAP)
}

async function resolveModel(ctx: any, sessionID: string): Promise<{ providerID: string; id: string } | undefined> {
  const override = parseModelRef(process.env.DISTILL_MODEL)
  if (override) return override
  const info: any = await ctx.session.get({ sessionID }).catch(() => undefined)
  return info?.model ?? info?.data?.model
}

function artifactPath(candidate: Candidate): string {
  const root = outputRoot()
  if (candidate.kind === "skill") return `${root}/skills/${candidate.name}/SKILL.md`
  if (candidate.kind === "command") return `${root}/commands/${candidate.name}.md`
  return `${root}/agents/${candidate.name}.md`
}

function renderArtifact(candidate: Candidate): string {
  const description = JSON.stringify(candidate.purpose)
  if (candidate.kind === "skill") {
    return [
      "---",
      `name: ${candidate.name}`,
      `description: ${description}`,
      "---",
      "",
      candidate.purpose,
      "",
      "## Steps",
      ...candidate.steps.map((step, index) => `${index + 1}. ${step}`),
      "",
    ].join("\n")
  }
  if (candidate.kind === "command") {
    return [
      "---",
      `description: ${description}`,
      "---",
      "",
      candidate.purpose,
      "",
      ...candidate.steps.map((step) => `- ${step}`),
      "",
    ].join("\n")
  }
  return [
    "---",
    `description: ${description}`,
    "mode: subagent",
    "---",
    "",
    candidate.purpose,
    "",
    ...candidate.steps.map((step) => `- ${step}`),
    "",
  ].join("\n")
}

async function writeArtifact(candidate: Candidate): Promise<"written" | "duplicate"> {
  const path = artifactPath(candidate)
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(path, renderArtifact(candidate), { flag: "wx" })
    return "written"
  } catch (error) {
    if ((error as { code?: unknown })?.code === "EEXIST") return "duplicate"
    throw error
  }
}

function describe(candidates: Candidate[]): string {
  if (candidates.length === 0) return "No candidates found."
  return candidates
    .map((candidate, index) => `${index + 1}. [${candidate.confidence}] ${candidate.kind} ${candidate.name}: ${candidate.purpose} (${candidate.steps.length} steps)`)
    .join("\n")
}

const plugin = Plugin.define({
  id: "distill",
  async setup(ctx: any) {
    await ctx.command.transform((editor: any) => {
      editor.add({
        name: "distill",
        description: "Find repeated workflows and propose skills, commands, or subagents",
        execute: async ({ sessionID, prompt }: any) => {
          if (typeof sessionID !== "string") throw new Error("distill needs a session id")
          const text = typeof prompt?.text === "string" ? prompt.text.trim() : ""
          const lower = text.toLowerCase()

          if (lower === "apply" || lower.startsWith("apply ")) {
            const index = Number(text.replace(/^apply\s*/i, "").trim())
            const stored = await ctx.storage.get(`distill/${sessionID}`)
            const candidates = Array.isArray(stored) ? (stored as Candidate[]) : []
            if (!Number.isInteger(index) || index < 1 || index > candidates.length) {
              throw new Error("use /distill apply <n> after a proposal")
            }
            const candidate = candidates[index - 1]
            const result = await writeArtifact(candidate)
            if (result === "duplicate") throw new Error(`already exists: ${artifactPath(candidate)}`)
            return
          }

          if (lower === "list") {
            const stored = await ctx.storage.get(`distill/${sessionID}`)
            const candidates = Array.isArray(stored) ? (stored as Candidate[]) : []
            throw new Error(`${describe(candidates)}\ndistill ${VERSION}`)
          }

          const named = text.split(/\s+/).filter((value) => value.startsWith("ses"))
          const targets = named.length ? named : [sessionID]
          const transcript = await gatherTranscript(ctx, targets)
          const model = await resolveModel(ctx, sessionID)
          if (!model?.providerID || !model?.id) throw new Error("could not resolve the model; set DISTILL_MODEL")

          const result = await ctx.experimental.generate.text({
            model: { providerID: model.providerID, id: model.id },
            prompt: candidatePrompt(transcript),
          })
          const candidates = parseCandidates(result?.text)
          await ctx.storage.set(`distill/${sessionID}`, candidates)
          throw new Error(`${describe(candidates)}\ndistill ${VERSION}`)
        },
      })
    })
  },
})

export { artifactPath, gatherTranscript, parseCandidates, parseModelRef, renderArtifact, writeArtifact, VERSION }
export default plugin
