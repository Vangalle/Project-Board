import React, { createContext, useContext, useEffect, useState } from 'react';
import type { CommKind, G4Palette, TaskStatus } from './types';

export type Lang = 'zh' | 'en';

const DICT = {
  zh: {
    // Header & Nav
    appSubtitle: 'AGENT OPS',
    progress: '进度',
    tasks: '任务',
    goals: '分目标',
    stalled: '已搁置',
    promptBtn: '协议 / 校验',
    reloadTitle: '从磁盘重载 (R)',
    sseLive: 'SSE 实时同步',
    sseOffline: '离线重连中',
    shortcutHint: '[1-6]视图 [N]任务 [P]协议 [[]/[]]配色',
    goalNorthStar: '项目总目标',
    close: '收起',
    booting: '正在连接 Project-Board 后端...',
    backendErr: '无法连接后端',
    retry: '重试',

    // Tabs
    tabKanban: '看板',
    tabSwimlanes: '泳道',
    tabTimeline: '时间线',
    tabTree: '目标树图',
    tabComms: '协作消息',
    tabAgents: 'AGENT 控制台',

    // Palettes
    pal_braun: 'BRAUN·橙黑',
    pal_amber: 'TVA·流金暗黑',
    pal_titanium: 'TITANIUM·钛灰',
    pal_light: 'PURE·纯白',

    // Status labels
    st_unassigned: '未分配',
    st_assigned: '已分配/未开始',
    st_in_progress: '任务中',
    st_stalled: '已搁置',
    st_completed: '已完成',

    // Kanban
    searchPlaceholder: '搜索 ID / 标题 / 标签...',
    allGoals: '全部分目标',
    allAgents: '全部 Agent',
    kanbanHint: '[拖拽] 切换状态 · [@选人] 触发自动认领 · [N] 新建',
    newTask: '新建任务',
    stalledRule: '自动规则 // 超过 72h 未推进自动标为已搁置',
    dropZone: '拖入任务至此',
    selfClaimed: '自主认领',
    claimed: '已认领',
    unassignedOption: '@未分配',

    // Swimlanes
    swimlaneBy: '泳道维度::',
    groupGoal: '按分目标 GOAL',
    groupAgent: '按 AGENT (拖入自动认领)',
    groupPriority: '按优先级 P0-P3',
    swimlaneAgentHint: '拖拽任务至某 Agent 泳道即自动分配并触发认领',
    swimlaneEmpty: '当前暂无泳道数据 · 可先按 G 创建第一个分目标，或按 N 创建第一个任务',

    // Timeline
    timelineHeader: 'TIMELINE // 分目标演化与分支时间线',
    mainTrack: '主时间线',
    branchTrack: '并行分支',
    newForkGoal: '新建分叉目标',
    role_origin: '起点',
    role_continuation: '主线',
    role_fork: '分支',
    role_merge: '汇合',
    noSubTasks: '暂无子任务',
    noGoalsTitle: '当前尚无分目标节点',
    noGoalsDesc: '创建分目标并设置前置继承关系，即可自动绘制分支与汇合时间线',
    createFirstGoal: '创建第一个分目标',

    // Tree
    treeHeader: 'GOAL_TREE // 总目标 → 分目标 → 任务分解树',
    treeGraph: '树形图',
    treeOutline: '大纲树',

    // Comms / Messages
    commsExplainTitle: '什么是「协作消息」？',
    commsExplainBody:
      '这是多 Agent 之间以真实 Markdown 文件（.pboard/comms/*.md）为介质的留言板：每次分配任务、Agent 认领回执、跨 Agent 交接上下文、或 Merge Agent 合并分支后，都会自动落盘记录；你也可以在右侧手动给指定 Agent 留言。',
    filterAll: '全部',
    filterHandoff: '任务交接 / 同步',
    filterClaim: '分配与认领回执',
    filterBlocker: '阻塞 / 提问 / 评审',
    fileRecords: '条文件记录',
    commsEmpty: '当前筛选下暂无协作消息文件',
    writeCommTitle: '给 Agent 写协作留言（落盘 .md）',
    fromLabel: '发送方 FROM',
    toLabel: '接收方 TO',
    kindLabel: '消息类型',
    taskRefLabel: '关联任务',
    noLink: '无关联',
    bodyLabel: '消息正文 (MARKDOWN)',
    commPlaceholder: '例如：后端 API 已就绪，接口定义见 handlers.go，请前端 Agent 接手对接...',
    sendComm: '发送并写入 comms/',
    writing: '写入中...',
    broadcastAll: '全体广播 (@*)',
    humanLead: '@user (人类主管)',
    kind_handoff: '任务交接',
    kind_claim_request: '分配通知',
    kind_claim_ack: '认领回执',
    kind_update: '进度同步',
    kind_question: '协作提问',
    kind_review: '代码评审',
    kind_blocker: '阻塞告警',

    // Task Drawer
    stalledAlertTitle: '已触发 72 小时自动搁置规则',
    stalledAlertDesc: '小时未推进。下方追加进度日志即可自动恢复为「任务中」。',
    assignAgent: '分配 AGENT',
    statusTag: '状态 TAG',
    claimNow: '立即认领',
    markComplete: '标记完成',
    releaseClaim: '释放',
    execAssignee: '执行 / 分配给',
    assignerSource: '分配者 / 来源',
    claimLocker: '认领锁定者',
    selfClaimLabel: '自主认领 (Self)',
    notClaimed: '未认领',
    created: '创建时间',
    started: '开始时间',
    active: '最近活跃',
    doneTime: '完成时间',
    codeFiles: '关联代码文件',
    gitCommits: '关联 GIT COMMITS',
    appendLog: '追加进度日志',
    logPlaceholder: '输入推进日志（自动刷新活跃时间）...',
    logBtn: '记录',
    rawMarkdown: '任务正文 (MARKDOWN)',
    linkedComms: '关联协作消息',
    deleteTaskFile: '删除任务文件',

    // Agent Control Panel
    probingEngines: '正在探测本机与 WSL 的 Codex / Pi 引擎...',
    enginesLabel: '可用引擎 //',
    addAgentBtn: '新增 CODEX / PI AGENT',
    agentPoolTitle: 'AGENT 实例池',
    agentPoolHint: '仅支持 codex / pi · 分配任务后自动认领执行（无后台乱抢单）',
    worktreeBadge: 'WORKTREE 隔离',
    sharedBadge: '共享目录',
    pausedLabel: '已暂停',
    activeLabel: '接单中',
    viewLogs: '查看日志',
    stopAndRelease: '强停并释放',
    pickTask: '选择任务派发...',
    customPromptPlaceholder: '或补充指令（支持直接执行）...',
    previewBtn: '预览',
    runBtn: '执行',
    worktreeSection: '轻量 WORKTREE 隔离区 & MERGE AGENT 合并协调',
    autoCleanMerge: '合并后自动清理',
    noGitHint: '当前项目 scope 目录尚未有 Git 提交记录，完成首次 commit 后即可启用 Worktree 隔离与 Merge Agent 自动合并。',
    noWorktreeHint: '暂无配置为 Worktree 隔离的 Agent。在上方将隔离模式设为 worktree 即可按需创建并一键清理。',
    initWorktree: '+ 初始化隔离区',
    mergeByAgent: 'Merge Agent 合并',
    directMerge: '快速 Git 合并',
    cleanWorktree: '清理 Worktree',
    noRunsYet: '尚无运行记录（在左侧派发任务或合并即可查看实时流）',
    consoleReady: '就绪 · 选择左侧 Agent 派发任务或发起 Merge Agent 合并',
    waitingOutput: '等待进程输出流...',
    wt_clean: 'CLEAN 可无冲突合并',
    wt_conflict: 'CONFLICT 有冲突 · 建议 Merge Agent',
    wt_dirty: 'DIRTY 有未提交改动',
    wt_up_to_date: 'UP_TO_DATE 无新增提交',
    wt_missing: '未初始化（运行时自动创建）',
    wt_no_git: '非 Git 仓库',
    changedFiles: '变更文件：',
    // Agent Editor
    newAgentTitle: '新建 AGENT // CODEX 或 PI',
    editAgentTitle: '编辑 AGENT //',
    displayName: '显示名称',
    engineLabel: '引擎 ENGINE',
    runtimeLabel: '运行位置 RUNTIME',
    runtimeNative: '本机原生',
    runtimeWSL: 'WSL 子系统',
    isolationLabel: '工作区隔离',
    isoWorktree: '独立 Worktree',
    isoShared: '共享项目目录',
    roleLabel: '角色 ROLE',
    wslDistroLabel: 'WSL 发行版 (留空走默认)',
    wslDefaultDistro: '默认 WSL 发行版',
    wslPathTip: 'Windows 路径（如 D:\\Proj 或 \\\\wsl.localhost\\...）执行时会自动映射为 WSL 内 Linux 路径。',
    modelPickerTitle: '模型选择 MODEL',
    scanningModels: '正在扫描可用模型...',
    scannedCount: '已扫描',
    modelsUnit: '个',
    rescanBtn: '重新扫描',
    filterModelPlaceholder: '筛选已扫描模型（如 gpt / deepseek / kimi / qwen）...',
    followDefaultModel: '跟随引擎默认模型（不传 --model）',
    selectedDefault: '✓ 默认',
    autoClaimToggle: '分配任务时自动认领并拉起执行',
    isMergerToggle: '设为 Merge 合并协调 Agent',
    cancel: '取消',
    saveAgent: '保存配置',
    saving: '保存中...',
    // Modals
    createTaskTitle: '新建任务 // .pboard/tasks/*.md',
    createGoalTitle: '新建分目标 // 时间线节点',
    taskTitleLabel: '任务标题 *',
    goalTitleLabel: '分目标标题 *',
    autoClaimCreate: '原子创建并立即认领（直接进入任务中）',
    commitTask: '创建任务',
    commitGoal: '创建分目标',
    copy: '复制',
    copied: '已复制',
    // SSE & Toasts
    ev_task_assigned: '任务已分配，等待 Agent 自动认领',
    ev_task_claimed: 'Agent 已自动认领任务',
    ev_task_completed: '任务已完成',
    ev_task_created: '新建任务',
    ev_task_stalled: '任务超过 3 天未推进，已自动标为搁置',
    ev_goal_created: '新建分目标',
    ev_comm_posted: '收到新的 Agent 文件消息',
    ev_board_reloaded: '文件变更已实时同步',
    // Tooltips & misc
    goalNorthStarTooltip: '点击展开/收起项目总目标',
    paletteSwitchTooltip: '按 [ 或 ] 切换配色主题',
    langSwitchTooltip: '切换中英文界面 (EN / 中文)',
    assignTip: '指派 Agent（写入 comms/ 并触发自动认领）',
    zoomOut: '缩小',
    zoomIn: '放大',
    resetZoom: '重置缩放',
    fitCanvas: '适配画布',
    refreshProbes: '刷新探针与 Worktree 状态',
    pauseResumeTip: '暂停/恢复自动认领',
    editConfigTip: '编辑配置',
    deleteAgentTip: '删除 Agent',
    previewCmdTip: '预览实际执行的 CLI 命令与注入 Prompt',
    binaryPathWSL: 'WSL 内 Linux 可执行路径 BINARY_PATH (可选，留空自动探测)',
    binaryPathNative: '本机可执行路径 BINARY_PATH (可选，留空自动探测)',
    binaryPathWSLPlaceholder: '如 /home/user/.local/bin/pi 或留空自动探测',
    binaryPathNativePlaceholder: '如 C:\\Users\\...\\pi.cmd 或留空自动探测',
    sysPromptAppend: '附加角色提示词 SYSTEM_PROMPT_APPEND (可选)',
    sysPromptPlaceholder: '例如：修改代码前先跑测试，严禁改动无关模块...',
    piToolsWhitelist: 'PI TOOLS 白名单',
    sandboxRecommended: 'workspace-write (推荐)',
    sandboxReadOnly: 'read-only (只读评审)',
    selectedModelPrefix: '已选:',
    clearCustomModelTip: '清除自定义模型，恢复跟随引擎默认',
    inheritsFromHint: 'INHERITS_FROM (多选形成时间线汇合节点)',
    taskTitlePlaceholder: '任务标题...',
    goalTitlePlaceholder: '分目标标题...',
    bodyPlaceholder: '## 任务描述\n...',
    dirtySuffix: '未提交改动',
    unassignedText: '未分配',
    agentDisplayPlaceholder: 'Codex 后端工程师',
    wslDistroPlaceholder: '如 Ubuntu（留空用默认 WSL）',
  },
  en: {
    // Header & Nav
    appSubtitle: 'AGENT OPS',
    progress: 'PROGRESS',
    tasks: 'TASKS',
    goals: 'GOALS',
    stalled: 'STALLED',
    promptBtn: 'PROMPT',
    reloadTitle: 'Reload from disk (R)',
    sseLive: 'SSE_LIVE',
    sseOffline: 'OFFLINE',
    shortcutHint: '[1-6]Views [N]Task [P]Spec [[]/[]]Theme',
    goalNorthStar: 'PROJECT NORTH STAR',
    close: 'CLOSE',
    booting: '[BOOT] CONNECTING TO PBOARD DAEMON...',
    backendErr: 'BACKEND UNREACHABLE',
    retry: 'RETRY',

    // Tabs
    tabKanban: 'Kanban',
    tabSwimlanes: 'Swimlanes',
    tabTimeline: 'Timeline',
    tabTree: 'Goal Tree',
    tabComms: 'Messages',
    tabAgents: 'Agent Deck',

    // Palettes
    pal_braun: 'BRAUN',
    pal_amber: 'TVA GOLD',
    pal_titanium: 'TITANIUM',
    pal_light: 'PURE WHITE',

    // Status labels
    st_unassigned: 'Unassigned',
    st_assigned: 'Assigned',
    st_in_progress: 'In Progress',
    st_stalled: 'Stalled',
    st_completed: 'Completed',

    // Kanban
    searchPlaceholder: 'grep id / title / tag...',
    allGoals: 'All Goals',
    allAgents: 'All Agents',
    kanbanHint: '[DRAG] Status · [@SELECT] Auto-Claim · [N] New Task',
    newTask: 'NEW TASK',
    stalledRule: 'AUTO_RULE // idle > 72h => STALLED',
    dropZone: 'DROP ZONE',
    selfClaimed: 'Self-Claimed',
    claimed: 'Claimed',
    unassignedOption: '@unassigned',

    // Swimlanes
    swimlaneBy: 'GROUP_BY::',
    groupGoal: 'By Goal',
    groupAgent: 'By Agent (Drop to Auto-Claim)',
    groupPriority: 'By Priority (P0-P3)',
    swimlaneAgentHint: 'Drop any card into an Agent lane to assign & trigger auto-claim',
    swimlaneEmpty: 'No lanes yet · Press G to create your first sub-goal or N to create a task',

    // Timeline
    timelineHeader: 'TIMELINE // Sub-Goal Inheritance & Branching Graph',
    mainTrack: 'MAIN TRACK',
    branchTrack: 'BRANCH',
    newForkGoal: 'NEW BRANCH GOAL',
    role_origin: 'ORIGIN',
    role_continuation: 'MAINLINE',
    role_fork: 'FORK',
    role_merge: 'MERGE',
    noSubTasks: 'No tasks yet',
    noGoalsTitle: 'No Sub-Goals Yet',
    noGoalsDesc: 'Create sub-goals with inherits_from links to render the branching & merging timeline.',
    createFirstGoal: 'Create First Sub-Goal',

    // Tree
    treeHeader: 'GOAL_TREE // Project -> Sub-Goals -> Tasks Roll-Up',
    treeGraph: 'Graph',
    treeOutline: 'Outline',

    // Comms / Messages
    commsExplainTitle: 'What is Messages?',
    commsExplainBody:
      'File-backed inter-agent bulletin board (.pboard/comms/*.md). Every assignment, agent claim ack, cross-agent handoff, blocker, and Merge Agent report is persisted here as a Markdown file.',
    filterAll: 'All',
    filterHandoff: 'Handoffs & Updates',
    filterClaim: 'Assign & Claim Acks',
    filterBlocker: 'Blockers & Reviews',
    fileRecords: 'files',
    commsEmpty: 'No messages match this filter',
    writeCommTitle: 'POST MESSAGE TO .pboard/comms/',
    fromLabel: 'FROM',
    toLabel: 'TO',
    kindLabel: 'KIND',
    taskRefLabel: 'TASK REF',
    noLink: 'None',
    bodyLabel: 'MESSAGE BODY (MARKDOWN)',
    commPlaceholder: 'e.g. Backend REST API ready in handlers.go — handing off to @pi-frontend...',
    sendComm: 'COMMIT TO COMMS/',
    writing: 'WRITING...',
    broadcastAll: 'Broadcast (@*)',
    humanLead: '@user (Lead)',
    kind_handoff: 'Handoff',
    kind_claim_request: 'Assigned',
    kind_claim_ack: 'Claim Ack',
    kind_update: 'Update',
    kind_question: 'Question',
    kind_review: 'Review',
    kind_blocker: 'Blocker',

    // Task Drawer
    stalledAlertTitle: 'AUTO-STALLED (>72H IDLE)',
    stalledAlertDesc: 'hours since last activity. Append a progress note below to resume In Progress.',
    assignAgent: 'ASSIGN AGENT',
    statusTag: 'STATUS TAG',
    claimNow: 'CLAIM NOW',
    markComplete: 'COMPLETE',
    releaseClaim: 'RELEASE',
    execAssignee: 'ASSIGNEE',
    assignerSource: 'ASSIGNED BY',
    claimLocker: 'CLAIMED BY',
    selfClaimLabel: 'Self-Claimed',
    notClaimed: 'Unclaimed',
    created: 'CREATED',
    started: 'STARTED',
    active: 'LAST ACTIVE',
    doneTime: 'COMPLETED',
    codeFiles: 'LINKED CODE FILES',
    gitCommits: 'LINKED GIT COMMITS',
    appendLog: 'APPEND PROGRESS LOG',
    logPlaceholder: 'Log progress (auto-refreshes last_activity_at)...',
    logBtn: 'LOG',
    rawMarkdown: 'RAW MARKDOWN',
    linkedComms: 'RELATED MESSAGES',
    deleteTaskFile: 'DELETE TASK FILE',

    // Agent Control Panel
    probingEngines: 'PROBING LOCAL & WSL CODEX / PI ENGINES...',
    enginesLabel: 'ENGINES //',
    addAgentBtn: 'NEW CODEX / PI AGENT',
    agentPoolTitle: 'AGENT POOL',
    agentPoolHint: 'Codex & Pi · Dispatched on explicit assignment or manual run',
    worktreeBadge: 'WORKTREE',
    sharedBadge: 'SHARED DIR',
    pausedLabel: 'PAUSED',
    activeLabel: 'READY',
    viewLogs: 'LOGS',
    stopAndRelease: 'STOP & RELEASE',
    pickTask: 'Select task to run...',
    customPromptPlaceholder: 'Or custom instruction...',
    previewBtn: 'PREVIEW',
    runBtn: 'RUN',
    worktreeSection: 'ISOLATED WORKTREES & MERGE AGENT COORDINATOR',
    autoCleanMerge: 'Auto-clean after merge',
    noGitHint: 'Initialize at least one git commit in project scope to unlock lightweight Worktrees & Merge Agent.',
    noWorktreeHint: 'No worktree-isolated agents yet. Set isolation to Worktree on any agent above.',
    initWorktree: '+ INIT WORKTREE',
    mergeByAgent: 'MERGE WITH AGENT',
    directMerge: 'FAST GIT MERGE',
    cleanWorktree: 'CLEAN WORKTREE',
    noRunsYet: 'No runs yet — dispatch a task or merge a branch on the left to stream live logs',
    consoleReady: 'Ready · Run any Codex/Pi agent or trigger a Merge Agent on the left',
    waitingOutput: 'Waiting for process stream...',
    wt_clean: 'CLEAN · READY TO MERGE',
    wt_conflict: 'CONFLICT · USE MERGE AGENT',
    wt_dirty: 'DIRTY · UNCOMMITTED FILES',
    wt_up_to_date: 'UP TO DATE',
    wt_missing: 'NOT INITIALIZED (AUTO ON RUN)',
    wt_no_git: 'NO GIT REPO',
    changedFiles: 'Changed:',
    // Agent Editor
    newAgentTitle: 'NEW AGENT // CODEX OR PI',
    editAgentTitle: 'EDIT AGENT //',
    displayName: 'DISPLAY NAME',
    engineLabel: 'ENGINE',
    runtimeLabel: 'RUNTIME',
    runtimeNative: 'Native',
    runtimeWSL: 'WSL',
    isolationLabel: 'ISOLATION',
    isoWorktree: 'Isolated Worktree',
    isoShared: 'Shared Scope Dir',
    roleLabel: 'ROLE',
    wslDistroLabel: 'WSL DISTRO (OPTIONAL)',
    wslDefaultDistro: 'Default WSL Distro',
    wslPathTip: 'Windows paths (D:\\Proj or \\\\wsl.localhost\\...) automatically translate to Linux paths inside WSL.',
    modelPickerTitle: 'MODEL SELECTOR',
    scanningModels: 'Scanning supported models...',
    scannedCount: 'Scanned',
    modelsUnit: 'models',
    rescanBtn: 'RESCAN',
    filterModelPlaceholder: 'Filter scanned models (e.g. gpt / deepseek / kimi / qwen)...',
    followDefaultModel: 'Use engine default model (omit --model)',
    selectedDefault: '✓ DEFAULT',
    autoClaimToggle: 'Auto-claim & launch when assigned a task',
    isMergerToggle: 'Designate as Merge Coordinator Agent',
    cancel: 'CANCEL',
    saveAgent: 'SAVE AGENT',
    saving: 'SAVING...',
    // Modals
    createTaskTitle: 'NEW TASK // .pboard/tasks/*.md',
    createGoalTitle: 'NEW SUB-GOAL // TIMELINE NODE',
    taskTitleLabel: 'TASK TITLE *',
    goalTitleLabel: 'GOAL TITLE *',
    autoClaimCreate: 'Atomically create & claim into In Progress',
    commitTask: 'CREATE TASK',
    commitGoal: 'CREATE GOAL',
    copy: 'COPY',
    copied: 'COPIED',
    // SSE & Toasts
    ev_task_assigned: 'Task assigned · awaiting auto-claim',
    ev_task_claimed: 'Agent auto-claimed task',
    ev_task_completed: 'Task completed',
    ev_task_created: 'Task created',
    ev_task_stalled: 'Task idle >72h · auto-flagged Stalled',
    ev_goal_created: 'Sub-goal created',
    ev_comm_posted: 'New agent message persisted',
    ev_board_reloaded: 'Disk changes synced live',
    // Tooltips & misc
    goalNorthStarTooltip: 'Toggle Project North Star',
    paletteSwitchTooltip: 'Press [ or ] to cycle color themes',
    langSwitchTooltip: 'Switch language (EN / 中文)',
    assignTip: 'Assign Agent (writes comms/ & triggers auto-claim)',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    resetZoom: 'Reset zoom',
    fitCanvas: 'Fit canvas',
    refreshProbes: 'Refresh engine probes & worktrees',
    pauseResumeTip: 'Pause / resume auto-claim',
    editConfigTip: 'Edit agent config',
    deleteAgentTip: 'Delete agent',
    previewCmdTip: 'Preview exact CLI command & injected prompt',
    binaryPathWSL: 'WSL LINUX BINARY_PATH (optional, auto-detected)',
    binaryPathNative: 'NATIVE BINARY_PATH (optional, auto-detected)',
    binaryPathWSLPlaceholder: 'e.g. /home/user/.local/bin/pi or leave empty',
    binaryPathNativePlaceholder: 'e.g. /opt/homebrew/bin/pi or leave empty',
    sysPromptAppend: 'SYSTEM_PROMPT_APPEND (optional)',
    sysPromptPlaceholder: 'e.g. Always run unit tests before committing...',
    piToolsWhitelist: 'PI TOOLS ALLOWLIST',
    sandboxRecommended: 'workspace-write (recommended)',
    sandboxReadOnly: 'read-only (review only)',
    selectedModelPrefix: 'Selected:',
    clearCustomModelTip: 'Clear custom model & use engine default',
    inheritsFromHint: 'INHERITS_FROM (select multiple to merge branches)',
    taskTitlePlaceholder: 'Task title...',
    goalTitlePlaceholder: 'Sub-goal title...',
    bodyPlaceholder: '## Objective\n...',
    dirtySuffix: 'uncommitted',
    unassignedText: 'Unassigned',
    agentDisplayPlaceholder: 'Codex Backend Engineer',
    wslDistroPlaceholder: 'e.g. Ubuntu (blank = default WSL)',
  },
} as const;

export type I18nKey = keyof typeof DICT.zh;

interface I18nCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: I18nKey) => string;
  statusLabel: (status: TaskStatus) => string;
  paletteLabel: (p: G4Palette) => string;
  commKindLabel: (k: CommKind) => string;
}

const Context = createContext<I18nCtx | null>(null);

function detectInitialLang(): Lang {
  const q = new URLSearchParams(window.location.search).get('lang');
  if (q === 'en' || q === 'zh') return q;
  try {
    const saved = window.localStorage.getItem('pboard.lang');
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {}
  return 'zh';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      window.localStorage.setItem('pboard.lang', l);
    } catch {}
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('lang', lang);
    window.history.replaceState({}, '', url.toString());
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }, [lang]);

  const t = (key: I18nKey): string => DICT[lang][key] ?? DICT.zh[key];

  const statusLabel = (s: TaskStatus): string => t(`st_${s}` as I18nKey);
  const paletteLabel = (p: G4Palette): string => t(`pal_${p}` as I18nKey);
  const commKindLabel = (k: CommKind): string => t(`kind_${k}` as I18nKey);

  return (
    <Context.Provider value={{ lang, setLang, t, statusLabel, paletteLabel, commKindLabel }}>
      {children}
    </Context.Provider>
  );
};

export function useI18n(): I18nCtx {
  const ctx = useContext(Context);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
