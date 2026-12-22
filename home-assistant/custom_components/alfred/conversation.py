"""The conversation agent: sends what was said to Alfred and speaks the answer.

Alfred keeps each conversation as a chat of its own, so only the new words are sent. When
Alfred asks something, such as whether to unlock a door, the voice assistant listens again
for the answer.
"""

from typing import Literal

import aiohttp
from homeassistant.components import conversation
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_API_KEY, CONF_URL, MATCH_ALL
from homeassistant.core import HomeAssistant
from homeassistant.helpers import intent
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, TIMEOUT_SECONDS


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    async_add_entities([AlfredConversationEntity(entry)])


class AlfredConversationEntity(conversation.ConversationEntity):
    _attr_has_entity_name = True
    _attr_name = None

    def __init__(self, entry: ConfigEntry) -> None:
        self.entry = entry
        self._attr_unique_id = entry.entry_id
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)}, name="Alfred", manufacturer="Alfred"
        )

    @property
    def supported_languages(self) -> list[str] | Literal["*"]:
        return MATCH_ALL

    async def _async_handle_message(
        self, user_input: conversation.ConversationInput, chat_log: conversation.ChatLog
    ) -> conversation.ConversationResult:
        speech, listen_again = await self._ask_alfred(user_input.text, chat_log.conversation_id)
        response = intent.IntentResponse(language=user_input.language)
        response.async_set_speech(speech)
        return conversation.ConversationResult(
            response=response,
            conversation_id=chat_log.conversation_id,
            continue_conversation=listen_again,
        )

    async def _ask_alfred(self, text: str, conversation_id: str) -> tuple[str, bool]:
        """Alfred's answer, and whether it asked something and waits for a reply."""
        session = async_get_clientsession(self.hass)
        try:
            async with session.post(
                f"{self.entry.data[CONF_URL]}/api/voice/turn",
                json={
                    "text": text,
                    "conversationId": conversation_id,
                    "timezone": self.hass.config.time_zone,
                },
                headers={"Authorization": f"Bearer {self.entry.data[CONF_API_KEY]}"},
                timeout=aiohttp.ClientTimeout(total=TIMEOUT_SECONDS),
            ) as response:
                if response.status == 401:
                    return "Alfred turned down the voice key. Make a new one in Alfred's settings.", False
                if response.status != 200:
                    return f"Alfred couldn't answer, error {response.status}.", False
                answer = await response.json()
        except TimeoutError:
            return "Alfred took too long to answer.", False
        except aiohttp.ClientError:
            return "I can't reach Alfred right now.", False
        return answer.get("speech", ""), bool(answer.get("continueConversation"))
