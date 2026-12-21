"""Alfred in a real Home Assistant: set up, then a conversation that asks and is answered."""

from homeassistant import config_entries
from homeassistant.components import conversation
from homeassistant.const import CONF_API_KEY, CONF_URL
from homeassistant.core import Context, HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

URL = "http://alfred.local:3000"
KEY = "alfred_test-key"


async def test_setup_checks_the_key(hass: HomeAssistant, aioclient_mock) -> None:
    assert await async_setup_component(hass, "homeassistant", {})
    aioclient_mock.get(f"{URL}/api/voice/check", status=401)
    result = await hass.config_entries.flow.async_init(
        "alfred", context={"source": config_entries.SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_URL: f"{URL}/", CONF_API_KEY: "wrong"}
    )
    assert result["errors"] == {"base": "invalid_auth"}

    aioclient_mock.clear_requests()
    aioclient_mock.get(f"{URL}/api/voice/check", status=204)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_URL: f"{URL}/", CONF_API_KEY: KEY}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {CONF_URL: URL, CONF_API_KEY: KEY}


async def test_a_question_and_its_answer(hass: HomeAssistant, aioclient_mock) -> None:
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "conversation", {})
    entry = MockConfigEntry(domain="alfred", data={CONF_URL: URL, CONF_API_KEY: KEY})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    agent_id = "conversation.alfred"
    assert hass.states.get(agent_id) is not None

    aioclient_mock.post(
        f"{URL}/api/voice/turn",
        json={"speech": "Should I unlock the front door?", "continueConversation": True},
    )
    result = await conversation.async_converse(
        hass, "unlock the front door", None, Context(), agent_id=agent_id
    )
    assert result.response.speech["plain"]["speech"] == "Should I unlock the front door?"
    assert result.continue_conversation is True
    _, url, sent, headers = aioclient_mock.mock_calls[-1]
    assert sent["text"] == "unlock the front door"
    assert sent["conversationId"] == result.conversation_id
    assert headers["Authorization"] == f"Bearer {KEY}"

    # The answer goes in the same conversation, so Alfred hears it as the reply.
    aioclient_mock.clear_requests()
    aioclient_mock.post(
        f"{URL}/api/voice/turn",
        json={"speech": "Done, the front door is unlocked.", "continueConversation": False},
    )
    second = await conversation.async_converse(
        hass, "yes", result.conversation_id, Context(), agent_id=agent_id
    )
    assert second.conversation_id == result.conversation_id
    assert aioclient_mock.mock_calls[-1][2]["conversationId"] == result.conversation_id
    assert second.continue_conversation is False


async def test_alfred_away_is_said_out_loud(hass: HomeAssistant, aioclient_mock) -> None:
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "conversation", {})
    entry = MockConfigEntry(domain="alfred", data={CONF_URL: URL, CONF_API_KEY: KEY})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    aioclient_mock.post(f"{URL}/api/voice/turn", status=401)
    result = await conversation.async_converse(
        hass, "hello", None, Context(), agent_id="conversation.alfred"
    )
    assert "voice key" in result.response.speech["plain"]["speech"]
