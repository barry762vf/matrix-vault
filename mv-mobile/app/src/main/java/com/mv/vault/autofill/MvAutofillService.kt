package com.mv.vault.autofill

import android.app.assist.AssistStructure
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveRequest
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import com.mv.vault.data.MvManifest
import java.util.Locale

data class AutofillLoginEntry(
    val id: String,
    val title: String,
    val service: String,
    val username: String,
    val password: String,
    val url: String
)

/**
 * Zero-Knowledge RAM-only Autofill Cache.
 * Populated ONLY while MV Vault is unlocked and wiped immediately when the vault locks.
 */
object MvAutofillVaultCache {
    @Volatile
    private var entries: List<AutofillLoginEntry> = emptyList()

    fun updateFromManifest(manifest: MvManifest?) {
        if (manifest == null) {
            entries = emptyList()
            return
        }
        entries = manifest.items
            .filter { it.deletedAt == null && it.kind == "password" && it.password != null }
            .mapNotNull { item ->
                val p = item.password ?: return@mapNotNull null
                val user = p.username.ifBlank { p.email }
                if (user.isBlank() && p.password.isBlank()) return@mapNotNull null
                AutofillLoginEntry(
                    id = item.id,
                    title = item.title,
                    service = p.service.ifBlank { item.title },
                    username = user,
                    password = p.password,
                    url = p.url
                )
            }
    }

    fun clear() {
        entries = emptyList()
    }

    fun snapshot(): List<AutofillLoginEntry> = entries
}

@RequiresApi(Build.VERSION_CODES.O)
class MvAutofillService : AutofillService() {

    private data class ParsedFields(
        var usernameId: AutofillId? = null,
        var passwordId: AutofillId? = null,
        var webDomain: String? = null
    )

    override fun onFillRequest(
        request: FillRequest,
        cancellationSignal: CancellationSignal,
        callback: FillCallback
    ) {
        val logins = MvAutofillVaultCache.snapshot()
        if (logins.isEmpty()) {
            callback.onSuccess(null)
            return
        }

        val structure = request.fillContexts.lastOrNull()?.structure
        if (structure == null) {
            callback.onSuccess(null)
            return
        }

        val parsed = ParsedFields()
        val targetPackage = structure.activityComponent?.packageName.orEmpty().lowercase(Locale.US)
        for (i in 0 until structure.windowNodeCount) {
            val root = structure.getWindowNodeAt(i).rootViewNode ?: continue
            traverseNode(root, parsed)
        }

        if (parsed.usernameId == null && parsed.passwordId == null) {
            callback.onSuccess(null)
            return
        }

        val domain = parsed.webDomain?.lowercase(Locale.US).orEmpty()
        val ranked = logins.sortedByDescending { entry ->
            var score = 0
            val urlLow = entry.url.lowercase(Locale.US)
            val svcLow = entry.service.lowercase(Locale.US)
            val titleLow = entry.title.lowercase(Locale.US)
            if (domain.isNotBlank()) {
                val rootHost = domain.removePrefix("www.").substringBefore(".")
                if (urlLow.contains(domain) || (rootHost.length >= 3 && (svcLow.contains(rootHost) || titleLow.contains(rootHost)))) {
                    score += 100
                }
            }
            if (targetPackage.isNotBlank()) {
                val pkgWord = targetPackage.split(".").lastOrNull { it.length >= 3 && it != "android" && it != "app" }
                if (pkgWord != null && (svcLow.contains(pkgWord) || titleLow.contains(pkgWord) || urlLow.contains(pkgWord))) {
                    score += 60
                }
            }
            score
        }.take(8)

        val responseBuilder = FillResponse.Builder()
        var added = 0
        for (entry in ranked) {
            val label = if (entry.username.isNotBlank()) "${entry.service} (${entry.username})" else entry.service
            val presentation = RemoteViews(packageName, android.R.layout.simple_list_item_1).apply {
                setTextViewText(android.R.id.text1, "MV Vault: $label")
            }
            @Suppress("DEPRECATION")
            val dsBuilder = Dataset.Builder(presentation)
            var hasField = false
            @Suppress("DEPRECATION")
            parsed.usernameId?.let { uid ->
                if (entry.username.isNotBlank()) {
                    dsBuilder.setValue(uid, AutofillValue.forText(entry.username))
                    hasField = true
                }
            }
            @Suppress("DEPRECATION")
            parsed.passwordId?.let { pid ->
                if (entry.password.isNotBlank()) {
                    dsBuilder.setValue(pid, AutofillValue.forText(entry.password))
                    hasField = true
                }
            }
            if (hasField) {
                responseBuilder.addDataset(dsBuilder.build())
                added++
            }
        }

        callback.onSuccess(if (added > 0) responseBuilder.build() else null)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        callback.onSuccess()
    }

    private fun traverseNode(node: AssistStructure.ViewNode, out: ParsedFields) {
        val domain = node.webDomain
        if (!domain.isNullOrBlank() && out.webDomain == null) {
            out.webDomain = domain
        }

        val afId = node.autofillId
        if (afId != null) {
            val hints = node.autofillHints?.map { it.lowercase(Locale.US) }.orEmpty()
            val idEntry = node.idEntry.orEmpty().lowercase(Locale.US)
            val hintText = node.hint.orEmpty().lowercase(Locale.US)
            val inputType = node.inputType
            val isPasswordType =
                (inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                    (inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                    (inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD

            val looksLikePassword =
                hints.any { it == View.AUTOFILL_HINT_PASSWORD || it.contains("pass") } ||
                    isPasswordType ||
                    idEntry.contains("pass") ||
                    hintText.contains("password")

            val looksLikeUser =
                hints.any {
                    it == View.AUTOFILL_HINT_USERNAME ||
                        it == View.AUTOFILL_HINT_EMAIL_ADDRESS ||
                        it.contains("user") ||
                        it.contains("email")
                } ||
                    (inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS ||
                    (inputType and InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS ||
                    idEntry.contains("user") ||
                    idEntry.contains("email") ||
                    idEntry.contains("login") ||
                    hintText.contains("email") ||
                    hintText.contains("username")

            if (looksLikePassword && out.passwordId == null) {
                out.passwordId = afId
            } else if (looksLikeUser && out.usernameId == null) {
                out.usernameId = afId
            }
        }

        for (i in 0 until node.childCount) {
            val child = node.getChildAt(i) ?: continue
            traverseNode(child, out)
        }
    }
}
