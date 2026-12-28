import java.net.URI
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// sherpa-onnx (Apache 2.0) hears "Hey Alfred", and speaks with Kyutai's Pocket TTS (CC BY 4.0).
// The library and models are too big for git, so they're downloaded, and only used when they're
// exactly the ones this was tested with.
val engine = layout.buildDirectory.dir("engine").get().asFile
val library = File(engine, "sherpa-onnx.aar")
val fetchEngine by tasks.registering {
    val releases = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
    val model = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01"
    val archive = File(engine, "model.tar.bz2")
    val speech = File(engine, "voice.tar.bz2")
    val files = listOf(
        Triple(
            "$releases/v2.0.4/sherpa-onnx-2.0.4.aar",
            library,
            "1a0408dd0b315e20c2f7a340476c56e5581e923f44e0dc38e9f7750640905efc",
        ),
        Triple(
            "$releases/kws-models/$model.tar.bz2",
            archive,
            "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a",
        ),
        Triple(
            "$releases/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2",
            speech,
            "f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293",
        ),
    )
    outputs.dir(engine)
    doLast {
        for ((address, file, sum) in files) {
            URI(address).toURL().openStream().use { from -> file.outputStream().use(from::copyTo) }
            val found = MessageDigest.getInstance("SHA-256").digest(file.readBytes())
                .joinToString("") { "%02x".format(it) }
            check(found == sum) { "$address isn't the file it was: $found" }
        }
        copy {
            from(tarTree(resources.bzip2(archive)))
            into(File(engine, "assets/wake-word"))
            include("*/tokens.txt", "*/encoder-*.int8.onnx", "*/decoder-*-64.onnx", "*/joiner-*.int8.onnx")
            eachFile { path = name.replace(Regex("-epoch.*"), ".onnx") }
            includeEmptyDirs = false
        }
        copy {
            from(tarTree(resources.bzip2(speech)))
            into(File(engine, "assets/voice"))
            include("*/*.onnx", "*/*.json")
            eachFile { path = name }
            includeEmptyDirs = false
        }
    }
}

android {
    namespace = "home.alfred.assistant"
    compileSdk = 36

    defaultConfig {
        applicationId = "home.alfred.assistant"
        // The phone's own speech recognition, without the internet, came with Android 12.
        minSdk = 31
        targetSdk = 36
        versionCode = System.getenv("ALFRED_BUILD")?.toInt() ?: 1
        versionName = "1.$versionCode"
        ndk { abiFilters += (System.getenv("ALFRED_ABI") ?: "arm64-v8a") }
    }

    // Android only installs an update that's signed with the same key as the app it replaces.
    val keystore = System.getenv("ALFRED_KEYSTORE")
    if (keystore != null) {
        signingConfigs.create("own") {
            storeFile = file(keystore)
            storePassword = System.getenv("ALFRED_KEYSTORE_PASSWORD")
            keyAlias = "alfred"
            keyPassword = storePassword
        }
    }
    buildTypes.named("release") {
        signingConfig = signingConfigs.getByName(if (keystore != null) "own" else "debug")
    }

    sourceSets.named("main") { assets.srcDir(File(engine, "assets")) }
    packaging.jniLibs {
        useLegacyPackaging = true
        excludes += "**/libsherpa-onnx-c*.so"
    }
    testOptions.unitTests.isIncludeAndroidResources = true
}

kotlin { jvmToolchain(21) }

tasks.named("preBuild") { dependsOn(fetchEngine) }

dependencies {
    implementation(files(library))
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.robolectric:robolectric:4.16")
}
