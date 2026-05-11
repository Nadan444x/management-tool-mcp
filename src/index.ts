#!/usr/bin/env node
/**
 * management-tool-mcp — MCP server exposing the management-tool API as tools.
 *
 * Run via stdio. Connects to your local management-tool app using a bearer token.
 *
 * Required env vars:
 *   MGMT_API_TOKEN — personal access token (generate in Settings → API tokens)
 * Optional:
 *   MGMT_API_URL   — base URL (default: http://localhost:3000)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { api, ApiError } from './api-client.js'

// ── Tool schemas ────────────────────────────────────────────────────────
// Defined with zod for runtime validation + auto-derived JSON Schema for the LLM.

const StatusEnum   = z.enum(['backlog', 'todo', 'progress', 'review', 'done'])
const PriorityEnum = z.enum(['urgent', 'high', 'medium', 'low'])
const LabelEnum    = z.enum(['bug', 'feat', 'design', 'chore', 'docs'])

// Tool definitions: name, description, zod schema for input.
const TOOLS = [
  {
    name: 'list_projects',
    description: 'List all projects in the current workspace.',
    schema: z.object({}),
    handler: async () => api('/api/projects'),
  },
  {
    name: 'create_project',
    description: 'Create a new project. The `key` (2-5 uppercase letters) is used as the issue prefix, e.g. WEB-1.',
    schema: z.object({
      name:        z.string().min(1).describe('Display name, e.g. "Web app"'),
      key:         z.string().min(1).max(5).describe('Short uppercase identifier, e.g. "WEB"'),
      description: z.string().optional(),
      color:       z.string().optional().describe('Hex color, e.g. "#5b5bd6"'),
    }),
    handler: async (input: { name: string; key: string; description?: string; color?: string }) =>
      api('/api/projects', { method: 'POST', body: input }),
  },
  {
    name: 'list_issues',
    description: 'List all issues in the workspace. Returns the full set; filter in code if you need a subset.',
    schema: z.object({}),
    handler: async () => api('/api/issues'),
  },
  {
    name: 'get_issue',
    description: 'Fetch one issue by its MongoDB _id (NOT the human identifier like "WEB-3"). Use list_issues first if you only have the identifier.',
    schema: z.object({
      issueId: z.string().describe('MongoDB ObjectId of the issue.'),
    }),
    handler: async ({ issueId }: { issueId: string }) =>
      api(`/api/issues/${encodeURIComponent(issueId)}`),
  },
  {
    name: 'create_issue',
    description: 'Create a new issue inside a project. `projectId` is required. The assignee defaults to the token owner.',
    schema: z.object({
      title:       z.string().min(1),
      projectId:   z.string().describe('MongoDB ObjectId of the project.'),
      description: z.string().optional(),
      status:      StatusEnum.optional().describe('Defaults to "backlog".'),
      priority:    PriorityEnum.optional().describe('Defaults to "medium".'),
      label:       LabelEnum.optional().describe('Defaults to "feat".'),
      assigneeId:  z.string().optional().describe('MongoDB ObjectId of the assignee user. Defaults to the token owner.'),
      dueDate:     z.string().optional().describe('Free-form date string, e.g. "May 15" or "2026-05-15".'),
      points:      z.number().int().optional().describe('Story points (default: 1).'),
    }),
    handler: async (input: Record<string, unknown>) =>
      api('/api/issues', { method: 'POST', body: input }),
  },
  {
    name: 'update_issue',
    description: 'Patch one or more fields on an issue. Pass only the fields you want to change.',
    schema: z.object({
      issueId:     z.string(),
      title:       z.string().optional(),
      description: z.string().optional(),
      status:      StatusEnum.optional(),
      priority:    PriorityEnum.optional(),
      label:       LabelEnum.optional(),
      assigneeId:  z.string().nullable().optional().describe('Pass null to unassign.'),
      cycleId:     z.string().nullable().optional().describe('Pass null to remove from any cycle.'),
      dueDate:     z.string().optional(),
      points:      z.number().int().optional(),
    }),
    handler: async ({ issueId, ...rest }: { issueId: string } & Record<string, unknown>) =>
      api(`/api/issues/${encodeURIComponent(issueId)}`, { method: 'PATCH', body: rest }),
  },
  {
    name: 'delete_issue',
    description: 'Permanently delete an issue.',
    schema: z.object({ issueId: z.string() }),
    handler: async ({ issueId }: { issueId: string }) =>
      api(`/api/issues/${encodeURIComponent(issueId)}`, { method: 'DELETE' }),
  },
  {
    name: 'add_comment',
    description: 'Post a comment on an issue. The comment is attributed to the token owner.',
    schema: z.object({
      issueId: z.string(),
      body:    z.string().min(1),
    }),
    handler: async ({ issueId, body }: { issueId: string; body: string }) =>
      api(`/api/issues/${encodeURIComponent(issueId)}/comments`, { method: 'POST', body: { body } }),
  },
  {
    name: 'list_comments',
    description: 'List all comments on an issue, oldest first.',
    schema: z.object({ issueId: z.string() }),
    handler: async ({ issueId }: { issueId: string }) =>
      api(`/api/issues/${encodeURIComponent(issueId)}/comments`),
  },
  {
    name: 'list_cycles',
    description: 'List all cycles (sprints). Optionally filter by projectId.',
    schema: z.object({
      projectId: z.string().optional(),
    }),
    handler: async ({ projectId }: { projectId?: string }) =>
      api('/api/cycles', { query: { projectId } }),
  },
  {
    name: 'create_cycle',
    description: 'Create a new cycle. If projectId is omitted, the cycle is workspace-wide (issues from any project can be added).',
    schema: z.object({
      name:      z.string().min(1),
      projectId: z.string().optional().describe('Omit for a workspace-wide cycle.'),
      startDate: z.string().optional().describe('ISO date. Defaults to today.'),
      endDate:   z.string().optional().describe('ISO date. Defaults to start + 7 days.'),
      status:    z.enum(['UPCOMING', 'ACTIVE']).optional().describe('Defaults to UPCOMING.'),
      goal:      z.string().optional(),
    }),
    handler: async (input: Record<string, unknown>) =>
      api('/api/cycles', { method: 'POST', body: input }),
  },
  {
    name: 'get_cycle',
    description: 'Get a cycle by its _id, including the issues in it and suggested issues.',
    schema: z.object({ cycleId: z.string() }),
    handler: async ({ cycleId }: { cycleId: string }) =>
      api(`/api/cycles/${encodeURIComponent(cycleId)}`),
  },
  {
    name: 'list_members',
    description: 'List all members of the current workspace with their roles.',
    schema: z.object({}),
    handler: async () => api('/api/members'),
  },
] as const

// ── MCP server boot ─────────────────────────────────────────────────────

async function main() {
  const server = new Server(
    { name: 'management-tool-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } }
  )

  // List tools — convert zod schemas to JSON Schema for the LLM
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map(t => ({
      name: t.name,
      description: t.description,
      inputSchema: zodToJsonSchema(t.schema),
    })),
  }))

  // Tool dispatch — find the matching tool, validate input, run handler
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = TOOLS.find(t => t.name === req.params.name)
    if (!tool) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Unknown tool: ${req.params.name}` }],
      }
    }

    const parsed = tool.schema.safeParse(req.params.arguments ?? {})
    if (!parsed.success) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `Invalid arguments: ${parsed.error.message}` }],
      }
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (tool.handler as any)(parsed.data)
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
      }
    } catch (e) {
      const msg = e instanceof ApiError
        ? `API error (${e.status}): ${e.message}`
        : e instanceof Error ? e.message : String(e)
      return {
        isError: true,
        content: [{ type: 'text' as const, text: msg }],
      }
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
  // The MCP SDK keeps the process alive while the transport is open.
}

main().catch(err => {
  console.error('[management-tool-mcp] fatal error:', err)
  process.exit(1)
})

// ── Lightweight zod → JSON Schema converter ─────────────────────────────
// The MCP SDK expects JSON Schema. We only support the small subset our
// tools actually use — keeping the conversion in-house avoids a deps bloat.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function zodToJsonSchema(schema: z.ZodTypeAny): any {
  if (schema instanceof z.ZodObject) {
    const properties: Record<string, unknown> = {}
    const required: string[] = []
    for (const [key, val] of Object.entries(schema.shape as Record<string, z.ZodTypeAny>)) {
      properties[key] = zodToJsonSchema(val)
      if (!val.isOptional()) required.push(key)
    }
    return { type: 'object', properties, ...(required.length ? { required } : {}) }
  }
  if (schema instanceof z.ZodString)  return withDesc(schema, { type: 'string' })
  if (schema instanceof z.ZodNumber)  return withDesc(schema, { type: 'number' })
  if (schema instanceof z.ZodBoolean) return withDesc(schema, { type: 'boolean' })
  if (schema instanceof z.ZodEnum)    return withDesc(schema, { type: 'string', enum: schema.options })
  if (schema instanceof z.ZodOptional) return zodToJsonSchema(schema.unwrap())
  if (schema instanceof z.ZodNullable) {
    const inner = zodToJsonSchema(schema.unwrap())
    return { ...inner, nullable: true }
  }
  if (schema instanceof z.ZodArray) return { type: 'array', items: zodToJsonSchema(schema.element) }
  return {}  // fallback for any other types
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withDesc(schema: z.ZodTypeAny, base: any): any {
  return schema.description ? { ...base, description: schema.description } : base
}
