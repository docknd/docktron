package com.docknd.docktron

import java.net.URL

internal object ModelDownloadRules {
    fun isHttpsUrl(value: String): Boolean = runCatching {
        URL(value).let { it.protocol.equals("https", ignoreCase = true) && it.host.isNotBlank() }
    }.getOrDefault(false)

    fun maySendHuggingFaceToken(url: URL): Boolean =
        url.protocol.equals("https", ignoreCase = true) &&
            url.host.equals("huggingface.co", ignoreCase = true) &&
            (url.port == -1 || url.port == 443)
}
