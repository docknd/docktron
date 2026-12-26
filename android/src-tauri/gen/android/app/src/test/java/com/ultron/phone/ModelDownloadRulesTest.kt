package com.docknd.docktron

import java.net.URL
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelDownloadRulesTest {
    @Test
    fun modelDownloadsRequireHttpsAndAHost() {
        assertTrue(ModelDownloadRules.isHttpsUrl("https://huggingface.co/acme/model"))
        assertFalse(ModelDownloadRules.isHttpsUrl("http://huggingface.co/acme/model"))
        assertFalse(ModelDownloadRules.isHttpsUrl("https:///acme/model"))
    }

    @Test
    fun gatedTokenIsOnlyForwardedToTheExactHuggingFaceHost() {
        assertTrue(ModelDownloadRules.maySendHuggingFaceToken(URL("https://huggingface.co/model")))
        assertFalse(ModelDownloadRules.maySendHuggingFaceToken(URL("https://evilhuggingface.co/model")))
        assertFalse(ModelDownloadRules.maySendHuggingFaceToken(URL("https://huggingface.co.evil.example/model")))
        assertFalse(ModelDownloadRules.maySendHuggingFaceToken(URL("https://huggingface.co:8443/model")))
        assertFalse(ModelDownloadRules.maySendHuggingFaceToken(URL("https://huggingface.co@evil.example/model")))
        assertFalse(ModelDownloadRules.maySendHuggingFaceToken(URL("http://huggingface.co/model")))
    }
}
