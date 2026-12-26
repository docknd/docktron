package com.docknd.docktron

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {
    private val sha = "c49f7dd94f9f6034e79bed9a17df50cc023680cf841a0a92f2c79ed4ee771b2d"
    private val base = "https://github.com/docknd/docktron/releases/download"

    @Test fun onlyThisProjectsReleases() {
        assertTrue(UpdateRules.allowed("$base/android-v1.0.4-test/Docktron-1.0.4-test-arm64.apk", sha))
        for (url in listOf(
            "http://github.com/docknd/docktron/releases/download/android-v1.0.4-test/a.apk",
            "https://github.com.evil.com/docknd/Docktron/releases/download/android-v1/a.apk",
            "https://github.com/someone/Docktron/releases/download/android-v1/a.apk",
            "$base/v1.0.4/a.apk",
            "$base/android-v1/../../../../../someone/else/a.apk",
            "$base/android-v1/a.apk?x=/b.apk",
            "$base/android-v1/a.zip",
        )) assertFalse(url, UpdateRules.allowed(url, sha))
    }

    @Test fun githubRedirectHostsAreAllowedAndOthersBlocked() {
        // github.com 302s release downloads to a signed URL on this host:
        // blocking it was a candidate cause of "download stopped".
        assertTrue(UpdateRules.allowedHost("github.com"))
        assertTrue(UpdateRules.allowedHost("release-assets.githubusercontent.com"))
        assertTrue(UpdateRules.allowedHost("objects.githubusercontent.com"))
        assertTrue(UpdateRules.allowedHost("github-production-release-asset-2e65be.s3.amazonaws.com"))
        assertFalse(UpdateRules.allowedHost("github.com.evil.com"))
        assertFalse(UpdateRules.allowedHost("evil-release-assets.githubusercontent.com.evil.com"))
        assertFalse(UpdateRules.allowedHost("example.com"))
        assertFalse(UpdateRules.allowedHost(null))
        assertFalse(UpdateRules.allowedHost(""))
    }

    @Test fun resumeOnlyWhenRangeHonoured() {
        assertTrue(UpdateRules.resumeAppend(206, 1_000))
        assertFalse(UpdateRules.resumeAppend(200, 1_000)) // server ignored Range: restart file
        assertFalse(UpdateRules.resumeAppend(206, 0))
    }

    @Test fun backoffAndRealCauseErrors() {
        assertEquals(2_000L, UpdateRules.backoffMs(0))
        assertEquals(4_000L, UpdateRules.backoffMs(1))
        assertEquals(30_000L, UpdateRules.backoffMs(20))
        assertTrue(UpdateRules.errorMessage("http", "503 from release-assets.githubusercontent.com").contains("503"))
        assertTrue(UpdateRules.errorMessage("host-blocked", "evil.example").contains("blocked"))
        assertTrue(UpdateRules.errorMessage("no-space", "130 MB needed, 40 MB free").contains("40 MB free"))
        assertFalse(UpdateRules.errorMessage("timeout", "github.com").contains("Check your internet"))
        assertTrue(UpdateRules.isRetryableMessage(UpdateRules.errorMessage("http", "503 from github.com")))
        assertFalse(UpdateRules.isRetryableMessage(UpdateRules.errorMessage("host-blocked", "evil.example")))
    }

    @Test fun neverWithoutAFingerprint() {
        assertFalse(UpdateRules.allowed("$base/android-v1.0.4-test/a.apk", ""))
        assertFalse(UpdateRules.allowed("$base/android-v1.0.4-test/a.apk", sha.drop(1)))
    }
}
