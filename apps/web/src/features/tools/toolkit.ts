import { TOOL } from "@alfred/shared";
import type { ToolCallMessagePartComponent, Toolkit } from "@assistant-ui/react";
import { Component, createElement, type ReactNode } from "react";
import { BillsCard, BillUpdateCard } from "./bills/BillsCard";
import {
  ContactsCard,
  DriveCard,
  NotificationsCard,
  PhoneCard,
  PlacesCard,
  ScreenCard,
  SportsCard,
  SumCard,
} from "./everyday/EverydayCards";
import { CalendarListCard } from "./google/CalendarListCard";
import { DriveReadCard, DriveSearchCard } from "./google/DriveCards";
import { EmailDraftCard, EmailReplyCard, EmailSendCard } from "./google/EmailComposeCard";
import { EmailListCard } from "./google/EmailListCard";
import { EmailModifyCard } from "./google/EmailModifyCard";
import { AttachmentCard, EmailThreadCard } from "./google/EmailThreadCard";
import {
  EventCreateCard,
  EventDeleteCard,
  EventRespondCard,
  EventUpdateCard,
} from "./google/EventChangeCard";
import { EventListCard } from "./google/EventListCard";
import { FreeTimeCard } from "./google/FreeTimeCard";
import { TaskChangeCard, TaskDeleteCard, TaskListCard } from "./google/TaskCards";
import { HabitsCard } from "./home/HabitsCard";
import {
  AutomationDeleteCard,
  AutomationReadCard,
  AutomationSaveCard,
  CameraSnapshotCard,
  HomeHistoryCard,
  HomeLogbookCard,
  HomeNotifyCard,
  HomeServiceCard,
  HomeServicesCard,
  HomeStatesCard,
} from "./home/HomeCards";
import { ManualFindCard, ManualListCard, ManualSaveCard, UpkeepCard } from "./manuals/ManualCards";
import { PackagesCard } from "./packages/PackagesCard";
import { ProxmoxBackupCard, ProxmoxPowerCard, ProxmoxStatusCard } from "./proxmox/ProxmoxCards";
import {
  PromptCard,
  ReminderCard,
  ReminderListCard,
  ReminderRemoveCard,
} from "./reminders/ReminderCards";
import { RepliesCard } from "./replies/RepliesCards";
import { ReturnsCard } from "./returns/ReturnsCards";
import { SKILL_TOOLS, SkillCard } from "./SkillCard";
import { ShowSuggestCard, ShowsCard, ShowUpdateCard } from "./shows/ShowCards";
import { SpendingCard, SpendingChangeCard, SpendingCheckCard } from "./spending/SpendingCards";
import { TaxCard } from "./tax/TaxCards";
import {
  TripAnswerCard,
  TripCard,
  TripListCard,
  TripRemoveCard,
  TripTodayCard,
} from "./trips/TripCards";
import { UseToolsCard } from "./UseToolsCard";
import { WeatherCard } from "./weather/WeatherCard";
import { ReadPageCard } from "./web/ReadPageCard";
import { ResearchCard } from "./web/ResearchCard";
import { WebSearchCard } from "./web/WebSearchCard";

/**
 * How Alfred's server-side tools look in the thread. The tools themselves run on the server; these
 * entries only carry their renderers. Standalone cards sit in the message, outside the folded
 * "tool calls" group.
 */
const toolkit: Toolkit = {
  [TOOL.webSearch]: { type: "backend", display: "standalone", render: WebSearchCard },
  [TOOL.readPage]: { type: "backend", display: "standalone", render: ReadPageCard },
  [TOOL.deepResearch]: { type: "backend", display: "standalone", render: ResearchCard },

  [TOOL.gmailSearch]: { type: "backend", display: "standalone", render: EmailListCard },
  [TOOL.gmailReadThread]: { type: "backend", display: "standalone", render: EmailThreadCard },
  [TOOL.gmailGetAttachment]: { type: "backend", display: "standalone", render: AttachmentCard },
  [TOOL.gmailCreateDraft]: { type: "backend", display: "standalone", render: EmailDraftCard },
  [TOOL.gmailSend]: { type: "backend", display: "standalone", render: EmailSendCard },
  [TOOL.gmailReply]: { type: "backend", display: "standalone", render: EmailReplyCard },
  [TOOL.gmailModify]: { type: "backend", display: "standalone", render: EmailModifyCard },

  [TOOL.calendarListCalendars]: {
    type: "backend",
    display: "standalone",
    render: CalendarListCard,
  },
  [TOOL.calendarListEvents]: { type: "backend", display: "standalone", render: EventListCard },
  [TOOL.calendarFindFreeTime]: { type: "backend", display: "standalone", render: FreeTimeCard },
  [TOOL.calendarCreateEvent]: { type: "backend", display: "standalone", render: EventCreateCard },
  [TOOL.calendarUpdateEvent]: { type: "backend", display: "standalone", render: EventUpdateCard },
  [TOOL.calendarDeleteEvent]: { type: "backend", display: "standalone", render: EventDeleteCard },
  [TOOL.calendarRespond]: { type: "backend", display: "standalone", render: EventRespondCard },
  [TOOL.tasksList]: { type: "backend", display: "standalone", render: TaskListCard },
  [TOOL.tasksAdd]: { type: "backend", display: "standalone", render: TaskChangeCard },
  [TOOL.tasksUpdate]: { type: "backend", display: "standalone", render: TaskChangeCard },
  [TOOL.tasksDelete]: { type: "backend", display: "standalone", render: TaskDeleteCard },
  [TOOL.driveSearch]: { type: "backend", display: "standalone", render: DriveSearchCard },
  [TOOL.driveRead]: { type: "backend", display: "standalone", render: DriveReadCard },

  [TOOL.homeStates]: { type: "backend", display: "standalone", render: HomeStatesCard },
  [TOOL.homeCallService]: { type: "backend", display: "standalone", render: HomeServiceCard },
  [TOOL.homeListServices]: { type: "backend", display: "standalone", render: HomeServicesCard },
  [TOOL.homeHistory]: { type: "backend", display: "standalone", render: HomeHistoryCard },
  [TOOL.homeLogbook]: { type: "backend", display: "standalone", render: HomeLogbookCard },
  [TOOL.homeGetAutomation]: { type: "backend", display: "standalone", render: AutomationReadCard },
  [TOOL.homeSaveAutomation]: { type: "backend", display: "standalone", render: AutomationSaveCard },
  [TOOL.homeDeleteAutomation]: {
    type: "backend",
    display: "standalone",
    render: AutomationDeleteCard,
  },
  [TOOL.homeCameraSnapshot]: { type: "backend", display: "standalone", render: CameraSnapshotCard },
  [TOOL.homeHabits]: { type: "backend", display: "standalone", render: HabitsCard },
  [TOOL.homeNotify]: { type: "backend", display: "standalone", render: HomeNotifyCard },

  [TOOL.proxmoxStatus]: { type: "backend", display: "standalone", render: ProxmoxStatusCard },
  [TOOL.proxmoxPower]: { type: "backend", display: "standalone", render: ProxmoxPowerCard },
  [TOOL.proxmoxBackup]: { type: "backend", display: "standalone", render: ProxmoxBackupCard },

  [TOOL.billsList]: { type: "backend", display: "standalone", render: BillsCard },
  [TOOL.billsUpdate]: { type: "backend", display: "standalone", render: BillUpdateCard },
  [TOOL.spendingReport]: { type: "backend", display: "standalone", render: SpendingCard },
  [TOOL.spendingBudget]: { type: "backend", display: "standalone", render: SpendingChangeCard },
  [TOOL.spendingMove]: { type: "backend", display: "standalone", render: SpendingChangeCard },
  [TOOL.spendingCheck]: { type: "backend", display: "standalone", render: SpendingCheckCard },
  [TOOL.returnsList]: { type: "backend", display: "standalone", render: ReturnsCard },
  [TOOL.returnsAdd]: { type: "backend", display: "standalone", render: ReturnsCard },
  [TOOL.returnsDone]: { type: "backend", display: "standalone", render: ReturnsCard },
  [TOOL.taxList]: { type: "backend", display: "standalone", render: TaxCard },
  [TOOL.taxAdd]: { type: "backend", display: "standalone", render: TaxCard },
  [TOOL.taxMark]: { type: "backend", display: "standalone", render: TaxCard },
  [TOOL.repliesList]: { type: "backend", display: "standalone", render: RepliesCard },
  [TOOL.repliesDismiss]: { type: "backend", display: "standalone", render: RepliesCard },
  [TOOL.showsList]: { type: "backend", display: "standalone", render: ShowsCard },
  [TOOL.showsUpdate]: { type: "backend", display: "standalone", render: ShowUpdateCard },
  [TOOL.showsSuggest]: { type: "backend", display: "standalone", render: ShowSuggestCard },
  [TOOL.packagesList]: { type: "backend", display: "standalone", render: PackagesCard },
  [TOOL.manualsFind]: { type: "backend", display: "standalone", render: ManualFindCard },
  [TOOL.manualsSave]: { type: "backend", display: "standalone", render: ManualSaveCard },
  [TOOL.manualsList]: { type: "backend", display: "standalone", render: ManualListCard },
  [TOOL.manualsUpkeep]: { type: "backend", display: "standalone", render: UpkeepCard },
  [TOOL.manualsDone]: { type: "backend", display: "standalone", render: UpkeepCard },

  [TOOL.remindersAdd]: { type: "backend", display: "standalone", render: ReminderCard },
  [TOOL.remindersPrompt]: { type: "backend", display: "standalone", render: PromptCard },
  [TOOL.remindersList]: { type: "backend", display: "standalone", render: ReminderListCard },
  [TOOL.remindersRemove]: { type: "backend", display: "standalone", render: ReminderRemoveCard },

  [TOOL.tripsList]: { type: "backend", display: "standalone", render: TripListCard },
  [TOOL.tripsGet]: { type: "backend", display: "standalone", render: TripCard },
  [TOOL.tripsSave]: { type: "backend", display: "standalone", render: TripCard },
  [TOOL.tripsBook]: { type: "backend", display: "standalone", render: TripCard },
  [TOOL.tripsBuild]: { type: "backend", display: "standalone", render: TripCard },
  [TOOL.tripsSection]: { type: "backend", display: "standalone", render: TripCard },
  [TOOL.tripsRemove]: { type: "backend", display: "standalone", render: TripRemoveCard },
  [TOOL.tripsAnswer]: { type: "backend", display: "standalone", render: TripAnswerCard },
  [TOOL.tripsToday]: { type: "backend", display: "standalone", render: TripTodayCard },
  [TOOL.placesFind]: { type: "backend", display: "standalone", render: PlacesCard },
  [TOOL.placesDrive]: { type: "backend", display: "standalone", render: DriveCard },
  [TOOL.phoneNavigate]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneCall]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneText]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneNotifications]: {
    type: "backend",
    display: "standalone",
    render: NotificationsCard,
  },
  [TOOL.phoneScreen]: { type: "backend", display: "standalone", render: ScreenCard },
  [TOOL.phoneAlarm]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneTimer]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneMusic]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneOpen]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.phoneSet]: { type: "backend", display: "standalone", render: PhoneCard },
  [TOOL.contactsFind]: { type: "backend", display: "standalone", render: ContactsCard },
  [TOOL.calculate]: { type: "backend", display: "standalone", render: SumCard },
  [TOOL.convertMoney]: { type: "backend", display: "standalone", render: SumCard },
  [TOOL.timeIn]: { type: "backend", display: "standalone", render: SumCard },
  [TOOL.sports]: { type: "backend", display: "standalone", render: SportsCard },
  [TOOL.weather]: { type: "backend", display: "standalone", render: WeatherCard },
  [TOOL.tripsKeep]: { type: "backend", display: "standalone", render: TripTodayCard },

  [TOOL.useTools]: { type: "backend", display: "standalone", render: UseToolsCard },
  ...Object.fromEntries(
    SKILL_TOOLS.map((name) => [
      name,
      { type: "backend", display: "standalone", render: SkillCard },
    ]),
  ),
};

/**
 * Mastra answers a tool call the model filled in wrong with `{ error: true, message }`, the message
 * written for the model. The cards show `error` as a sentence, so this gives them one.
 */
export function readableResult(result: unknown): unknown {
  if (!result || typeof result !== "object" || (result as { error?: unknown }).error !== true) {
    return result;
  }
  return {
    ...result,
    error: "Alfred asked for this the wrong way, so nothing was done. It can try again.",
  };
}

type Entry = Toolkit[string] & { render?: ToolCallMessagePartComponent };

/**
 * Keeps a card that throws while drawing, say on a result shaped in a way it didn't expect, from
 * taking the whole page down with it. React only catches drawing errors in a class component.
 */
export class CardGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed
      ? createElement(
          "p",
          { className: "text-muted-foreground my-1 text-sm" },
          "This step couldn't be shown.",
        )
      : this.props.children;
  }
}

/** Every card, given its tool result with Mastra's "filled in wrong" made readable. */
const ReadableCard: ToolCallMessagePartComponent = (props) => {
  const render = (toolkit[props.toolName] as Entry | undefined)?.render;
  if (!render) return null;
  return createElement(
    CardGuard,
    null,
    createElement(render, { ...props, result: readableResult(props.result) }),
  );
};

export const alfredToolkit: Toolkit = Object.fromEntries(
  Object.entries(toolkit).map(([name, entry]) => [name, { ...entry, render: ReadableCard }]),
);
