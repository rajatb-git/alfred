from pathlib import Path

import custom_components
import pytest

# The test plugin brings its own custom_components folder; add ours to it.
custom_components.__path__.append(str(Path(__file__).parents[1] / "custom_components"))


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Lets Home Assistant load the Alfred integration from custom_components."""
    yield
