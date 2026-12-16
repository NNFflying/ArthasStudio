export interface ProbeError {
  name?: string;
  message?: string;
}

export interface ProbeRecord {
  label: string;
  transport: 'exec' | 'async_session' | 'none' | string;
  command: string | null;
  outcome: string;
  state?: string | null;
  statusCode?: number | null;
  statusMessage?: string | null;
  error?: ProbeError | null;
  elapsedMs?: number | null;
  pullsCount?: number | null;
  interrupted?: boolean;
  timedOut?: boolean;
  resultTypes: string[];
  contentTypes: string[];
  contentEventCount: number;
  enhancer?: { success?: boolean; effect?: Record<string, unknown> } | null;
}

export interface HelpOption {
  shortName?: string;
  longName?: string;
  acceptValue?: boolean;
  description?: string;
}

export interface HelpArgument {
  argName?: string;
  name?: string;
  required?: boolean;
  multiValued?: boolean;
}

export interface HelpInfo {
  name: string;
  summary: string;
  available: boolean;
  arguments: HelpArgument[];
  options: HelpOption[];
  usage: string | null;
  description: string | null;
  rawTypes?: string[];
}

export interface CommandInfo {
  name: string;
  zh: string;
  group: string;
  risk: string;
  phase: string;
  listedInHelp: boolean;
  help: HelpInfo | null;
  verdict: string;
  renderer: string;
  structured: boolean;
  nativeEventTypes: string[];
  contentEventTotal: number;
  anyOk: boolean;
  primaryProbe: ProbeRecord | null;
  probes: ProbeRecord[];
  notes: string[];
  fixture: string;
}

export interface Finding {
  id: string;
  kind: string;
  title: string;
  detail: string;
}

export interface ApiCheck {
  action: string;
  ok: boolean;
  state?: string | null;
  gotDashboard?: boolean;
  viaJoinedConsumer?: boolean;
  sameSession?: boolean;
  consumerChanged?: boolean;
  jobId?: number | null;
  error?: string;
}

export interface MatrixEnvironment {
  demoPid?: number;
  attachLauncherExit?: number | null;
  serverReachableAfterStop?: boolean;
  heapdumpBytes?: number | null;
  profilerOutputExists?: boolean;
  jfrDumpExists?: boolean;
  jfrRecordingId?: string | null;
  teeFileBytes?: number | null;
}

export interface CapabilityMatrix {
  schemaVersion: string;
  generatedAt: string;
  baseline: { arthasVersion: string; docsVersion: string; probeTarget: string };
  counts: {
    total: number;
    listedInHelp: number;
    missingFromHelp: number;
    probeRecords: number;
    anyOk: number;
    expectedServerStop?: number;
    structuredCommands: number;
    notAvailableViaHttp: number;
    clientSideRequired: number;
    targetLimitedOrBlocked: number;
  };
  lists: {
    helpMissing: string[];
    structuredCommands: string[];
    notAvailableViaHttp: string[];
    clientSideRequired: string[];
    targetLimitedOrBlocked: string[];
  };
  apiActions: { allOk: boolean; checks: ApiCheck[] };
  environment: MatrixEnvironment;
  findings: Finding[];
  commands: CommandInfo[];
}
