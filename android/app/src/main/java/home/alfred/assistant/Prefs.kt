package home.alfred.assistant

import android.content.Context

/** When "Hey Alfred" is listened for. It keeps the phone awake, so that's the owner's choice. */
enum class Listen { NEVER, SCREEN_ON, CHARGING_OR_CAR, ALWAYS }

/** What the app remembers, in its own storage that no other app can read. */
class Prefs(context: Context) {
    private val saved = context.getSharedPreferences("alfred", Context.MODE_PRIVATE)

    val address get() = saved.getString("address", null)
    val key get() = saved.getString("key", null)

    fun connect(address: String, key: String) =
        saved.edit().putString("address", address).putString("key", key).apply()

    fun disconnect() = saved.edit().remove("address").remove("key").apply()

    var listen: Listen
        get() = Listen.valueOf(saved.getString("listen", null) ?: Listen.NEVER.name)
        set(value) = saved.edit().putString("listen", value.name).apply()

    var readOut: ReadOut
        get() = ReadOut.valueOf(saved.getString("readOut", null) ?: ReadOut.NEVER.name)
        set(value) = saved.edit().putString("readOut", value.name).apply()

    var seesScreen: Boolean
        get() = saved.getBoolean("seesScreen", false)
        set(value) = saved.edit().putBoolean("seesScreen", value).apply()

    var answersLocked: Boolean
        get() = saved.getBoolean("answersLocked", false)
        set(value) = saved.edit().putBoolean("answersLocked", value).apply()
}
