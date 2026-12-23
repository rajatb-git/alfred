/** Tool names shared by the server (which defines them) and the web app (which renders them). */
export const TOOL = {
  useTools: "use_tools",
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
  driveSearch: "drive_search",
  driveRead: "drive_read",
  homeStates: "home_states",
  homeCallService: "home_call_service",
  homeListServices: "home_list_services",
  homeHistory: "home_history",
  homeLogbook: "home_logbook",
  homeGetAutomation: "home_get_automation",
  homeSaveAutomation: "home_save_automation",
  homeDeleteAutomation: "home_delete_automation",
  homeCameraSnapshot: "home_camera_snapshot",
  homeNotify: "home_notify",
  proxmoxStatus: "proxmox_status",
  proxmoxPower: "proxmox_power",
  proxmoxBackup: "proxmox_backup",
  packagesList: "packages_list",
  manualsFind: "manuals_find",
  manualsSave: "manuals_save",
  manualsList: "manuals_list",
  manualsUpkeep: "manuals_upkeep",
  manualsDone: "manuals_done",
  remindersAdd: "reminders_add",
  remindersPrompt: "reminders_prompt",
  remindersList: "reminders_list",
  remindersRemove: "reminders_remove",
  tripsList: "trips_list",
  tripsGet: "trips_get",
  tripsSave: "trips_save",
  tripsBook: "trips_book",
  tripsBuild: "trips_build",
  tripsSection: "trips_section",
  tripsRemove: "trips_remove",
  tripsAnswer: "trips_answer",
  tripsToday: "trips_today",
  tripsKeep: "trips_keep",
  weather: "weather_get",
  billsList: "bills_list",
  billsUpdate: "bills_update",
  placesFind: "places_find",
  placesDrive: "places_drive",
  contactsFind: "contacts_find",
  calculate: "sums_calculate",
  convertMoney: "sums_money",
  timeIn: "sums_time",
  sports: "sports_scores",
} as const;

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
