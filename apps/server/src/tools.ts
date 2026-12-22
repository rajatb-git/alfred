// Importing a toolset module registers it. Order here is the order tools are offered.
import "./web/tools";
import "./memory/tools";
import "./uploads/tools";
// Before the home, or small models take "turn off the homeassistant VM" for the house.
import "./proxmox/tools";
import "./google/gmail/tools";
import "./google/calendar/tools";
import "./google/tasks/tools";
import "./home/tools";
import "./mcp/tools";
