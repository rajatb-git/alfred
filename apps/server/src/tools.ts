// Importing a toolset module registers it. Order here is the order tools are offered.
import "./web/tools";
import "./memory/tools";
import "./uploads/tools";
import "./weather/tools";
import "./sums/tools";
import "./sports/tools";
import "./shows/tools";
import "./places/tools";
import "./phone/tools";
// These come before the home, or small models take "turn off the homeassistant VM" and "clean my
// espresso machine" for the house.
import "./proxmox/tools";
import "./manuals/tools";
import "./google/drive/tools";
import "./packages/tools";
import "./bills/tools";
import "./spending/tools";
import "./returns/tools";
import "./tax/tools";
import "./replies/tools";
import "./reminders/tools";
import "./trips/tools";
import "./google/contacts/tools";
import "./google/gmail/tools";
import "./google/calendar/tools";
import "./google/tasks/tools";
import "./home/tools";
import "./mcp/tools";
