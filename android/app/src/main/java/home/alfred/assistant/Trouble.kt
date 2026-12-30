package home.alfred.assistant

import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.provider.Settings
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private const val MOST_LINES = 200
private const val STACK_LINES = 12
/** What Android sets for a power button that opens the assistant. */
private const val OPENS_ASSISTANT = 5

private val EXITS = mapOf(
    ApplicationExitInfo.REASON_CRASH to "crashed",
    ApplicationExitInfo.REASON_CRASH_NATIVE to "crashed in his voice or hearing",
    ApplicationExitInfo.REASON_ANR to "stopped answering",
    ApplicationExitInfo.REASON_LOW_MEMORY to "was closed, as the phone was short of memory",
    ApplicationExitInfo.REASON_USER_REQUESTED to "was stopped by you, or updated",
    ApplicationExitInfo.REASON_USER_STOPPED to "was stopped along with the user",
    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE to "was closed for using too much",
    ApplicationExitInfo.REASON_PERMISSION_CHANGE to "was restarted, as a permission changed",
    ApplicationExitInfo.REASON_PACKAGE_UPDATED to "was updated",
)

private fun timeOf(at: Long) = SimpleDateFormat("MMM d, HH:mm:ss", Locale.US).format(Date(at))

private fun logOf(context: Context) = File(context.filesDir, "log.txt")

/** Keeps when something happened, for when he doesn't come up. Never what was said. */
@Synchronized
fun note(context: Context, what: String) {
    Log.i("Alfred", what)
    try {
        val log = logOf(context)
        val before = if (log.exists()) log.readLines().takeLast(MOST_LINES - 1) else emptyList()
        log.writeText((before + "${timeOf(System.currentTimeMillis())} $what").joinToString("\n"))
    } catch (problem: Exception) {
        // A full phone mustn't keep him from answering.
        Log.w("Alfred", "Couldn't keep a note", problem)
    }
}

/** Whether holding the power button opens something else. Null when the phone doesn't say. */
fun powerButtonOpensOther(context: Context): Boolean? = try {
    val set = Settings.Global.getInt(context.contentResolver, "power_button_long_press", -1)
    if (set < 0) null else set != OPENS_ASSISTANT
} catch (_: SecurityException) {
    null
}

/** Everything that may say why he didn't come up, to send to whoever looks into it. */
fun whatHappened(context: Context, standing: String): String {
    val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName
    val exits = context.getSystemService(ActivityManager::class.java)
        .getHistoricalProcessExitReasons(null, 0, 16)
        .joinToString("\n") { exit ->
            val why = EXITS[exit.reason] ?: "ended (reason ${exit.reason})"
            "${timeOf(exit.timestamp)} he $why. ${exit.description.orEmpty()}${stuckIn(exit)}"
        }
    return listOf(
        "Alfred assistant $version on ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}",
        standing,
        "Power button: ${when (powerButtonOpensOther(context)) {
            true -> "opens something else"
            false -> "opens the assistant"
            null -> "the phone doesn't say"
        }}",
        "When he ended:\n${exits.ifEmpty { "never" }}",
        "What he did:\n${logOf(context).takeIf(File::exists)?.readText() ?: "nothing yet"}",
    ).joinToString("\n\n")
}

/** What he was busy with when he stopped answering. */
private fun stuckIn(exit: ApplicationExitInfo): String {
    if (exit.reason != ApplicationExitInfo.REASON_ANR) return ""
    val trace = try {
        exit.traceInputStream?.bufferedReader()?.use { it.readLines() }.orEmpty()
    } catch (_: Exception) {
        emptyList()
    }
    return trace.dropWhile { !it.startsWith("\"main\"") }.take(STACK_LINES).joinToString("") { "\n    ${it.trim()}" }
}

/** Notes a crash before the phone closes him, as Android only keeps that there was one. */
class AlfredApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val android = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, problem ->
            note(this, "Crashed: ${Log.getStackTraceString(problem).lines().take(STACK_LINES * 2).joinToString("\n    ")}")
            android?.uncaughtException(thread, problem)
        }
    }
}
