/** Tool names shared by the server (which defines them) and the web app (which renders them). */
export const TOOL = {
  webSearch: "web_search",
  readPage: "read_page",
  deepResearch: "deep_research",
  readAttachment: "read_attachment",
  remember: "remember",
  forget: "forget",
  gmailSearch: "gmail_search",
  gmailReadThread: "gmail_read_thread",
  gmailGetAttachment: "gmail_get_attachment",
  gmailCreateDraft: "gmail_create_draft",
  gmailSend: "gmail_send",
  gmailReply: "gmail_reply",
  gmailModify: "gmail_modify",
  calendarListCalendars: "calendar_list_calendars",
  calendarListEvents: "calendar_list_events",
  calendarFindFreeTime: "calendar_find_free_time",
  calendarCreateEvent: "calendar_create_event",
  calendarUpdateEvent: "calendar_update_event",
  calendarDeleteEvent: "calendar_delete_event",
  calendarRespond: "calendar_respond",
  tasksList: "tasks_list",
  tasksAdd: "tasks_add",
  tasksUpdate: "tasks_update",
  tasksDelete: "tasks_delete",
  keepListNotes: "keep_list_notes",
  keepCreateNote: "keep_create_note",
  keepDeleteNote: "keep_delete_note",
} as const;

export type ToolName = (typeof TOOL)[keyof typeof TOOL];

/** Data part names streamed by tools (as `data-<name>`). */
export const DATA_PART = {
  researchProgress: "research-progress",
} as const;

export type ResearchProgress = {
  stage: "planning" | "searching" | "reading" | "writing" | "done";
  message: string;
  queries?: string[];
  sources?: { url: string; title: string }[];
  current?: string;
  done?: number;
  total?: number;
};
