package com.mv.vault.data

import org.json.JSONArray
import org.json.JSONObject

data class MvFolder(
    val id: String,
    val name: String,
    val parentId: String? = null,
    val icon: String = "folder",
    val color: String = "#10e87a",
    val pinHash: String? = null,
    val createdAt: String,
    val updatedAt: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        if (parentId != null) put("parentId", parentId) else put("parentId", JSONObject.NULL)
        put("icon", icon)
        put("color", color)
        if (!pinHash.isNullOrBlank()) put("pinHash", pinHash)
        put("createdAt", createdAt)
        put("updatedAt", updatedAt)
    }

    companion object {
        fun fromJson(o: JSONObject): MvFolder = MvFolder(
            id = o.optString("id"),
            name = o.optString("name", "Folder"),
            parentId = if (o.isNull("parentId")) null else o.optString("parentId").ifEmpty { null },
            icon = o.optString("icon", "folder"),
            color = o.optString("color", "#10e87a"),
            pinHash = if (o.isNull("pinHash")) null else o.optString("pinHash").ifEmpty { null },
            createdAt = o.optString("createdAt"),
            updatedAt = o.optString("updatedAt")
        )
    }
}

data class MvFilePayload(
    val blobId: String,
    val originalName: String,
    val extension: String,
    val mimeType: String,
    val size: Long,
    val sha256: String
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("blobId", blobId)
        put("originalName", originalName)
        put("extension", extension)
        put("mimeType", mimeType)
        put("size", size)
        put("sha256", sha256)
    }

    companion object {
        fun fromJson(o: JSONObject): MvFilePayload = MvFilePayload(
            blobId = o.optString("blobId"),
            originalName = o.optString("originalName"),
            extension = o.optString("extension"),
            mimeType = o.optString("mimeType", "application/octet-stream"),
            size = o.optLong("size", 0L),
            sha256 = o.optString("sha256")
        )
    }
}

data class MvPasswordPayload(
    val service: String,
    val username: String,
    val email: String = "",
    val password: String,
    val url: String = "",
    val category: String = "other",
    val totpSecret: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("service", service)
        put("username", username)
        if (email.isNotBlank()) put("email", email)
        put("password", password)
        if (url.isNotBlank()) put("url", url)
        put("category", category)
        if (totpSecret.isNotBlank()) put("totpSecret", totpSecret)
        put("recoveryCodes", JSONArray())
        put("customFields", JSONArray())
    }

    companion object {
        fun fromJson(o: JSONObject): MvPasswordPayload = MvPasswordPayload(
            service = o.optString("service"),
            username = o.optString("username"),
            email = o.optString("email"),
            password = o.optString("password"),
            url = o.optString("url"),
            category = o.optString("category", "other"),
            totpSecret = o.optString("totpSecret")
        )
    }
}

data class MvPersonPayload(
    val fullName: String,
    val relationship: String = "",
    val organization: String = "",
    val phones: List<String> = emptyList(),
    val emails: List<String> = emptyList()
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("fullName", fullName)
        put("aliases", JSONArray())
        put("relationship", relationship)
        put("organization", organization)
        put("phones", JSONArray(phones))
        put("emails", JSONArray(emails))
        put("socials", JSONArray())
        put("addresses", JSONArray())
        put("customFields", JSONArray())
        put("linkedItemIds", JSONArray())
    }

    companion object {
        fun fromJson(o: JSONObject): MvPersonPayload {
            fun listOf(key: String): List<String> {
                val arr = o.optJSONArray(key) ?: return emptyList()
                return (0 until arr.length()).mapNotNull { arr.optString(it).ifBlank { null } }
            }
            return MvPersonPayload(
                fullName = o.optString("fullName"),
                relationship = o.optString("relationship"),
                organization = o.optString("organization"),
                phones = listOf("phones"),
                emails = listOf("emails")
            )
        }
    }
}

data class MvNotePayload(
    val content: String,
    val format: String = "markdown"
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("content", content)
        put("format", format)
    }

    companion object {
        fun fromJson(o: JSONObject): MvNotePayload = MvNotePayload(
            content = o.optString("content"),
            format = o.optString("format", "markdown")
        )
    }
}

data class MvFinancePayment(
    val id: String,
    val amount: Double,
    val at: String,
    val note: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("amount", amount)
        put("at", at)
        if (note.isNotBlank()) put("note", note)
    }

    companion object {
        fun fromJson(o: JSONObject): MvFinancePayment = MvFinancePayment(
            id = o.optString("id"),
            amount = o.optDouble("amount", 0.0),
            at = o.optString("at"),
            note = o.optString("note")
        )
    }
}

data class MvFinancePayload(
    val entryType: String = "owed-to-me", // "owed-to-me" | "i-owe" | "cash" | "expense"
    val counterparty: String = "",
    val amount: Double = 0.0,
    val paidAmount: Double = 0.0,
    val currency: String = "IQD",
    val settled: Boolean = false,
    val dueDate: String = "",
    val note: String = "",
    val payments: List<MvFinancePayment> = emptyList(),
    val receiptBlobId: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("entryType", entryType)
        put("counterparty", counterparty)
        put("amount", amount)
        if (paidAmount > 0.0) put("paidAmount", paidAmount)
        put("currency", currency)
        put("settled", settled)
        if (dueDate.isNotBlank()) put("dueDate", dueDate)
        if (note.isNotBlank()) put("note", note)
        if (payments.isNotEmpty()) {
            put("payments", JSONArray().apply { payments.forEach { put(it.toJson()) } })
        }
        if (receiptBlobId.isNotBlank()) put("receiptBlobId", receiptBlobId)
    }

    companion object {
        fun fromJson(o: JSONObject): MvFinancePayload {
            val pArr = o.optJSONArray("payments")
            val payList = if (pArr != null) {
                (0 until pArr.length()).mapNotNull { idx ->
                    pArr.optJSONObject(idx)?.let { MvFinancePayment.fromJson(it) }
                }
            } else emptyList()
            return MvFinancePayload(
                entryType = o.optString("entryType", "owed-to-me"),
                counterparty = o.optString("counterparty"),
                amount = o.optDouble("amount", 0.0),
                paidAmount = o.optDouble("paidAmount", 0.0),
                currency = o.optString("currency", "IQD").ifBlank { "IQD" },
                settled = o.optBoolean("settled", false),
                dueDate = o.optString("dueDate"),
                note = o.optString("note"),
                payments = payList,
                receiptBlobId = o.optString("receiptBlobId")
            )
        }
    }
}

data class MvItem(
    val id: String,
    val kind: String, // "file" | "password" | "person" | "note" | "link" | "finance"
    val folderId: String? = null,
    val title: String,
    val tags: List<String> = emptyList(),
    val favorite: Boolean = false,
    val notes: String = "",
    val createdAt: String,
    val updatedAt: String,
    val deletedAt: String? = null,
    val file: MvFilePayload? = null,
    val password: MvPasswordPayload? = null,
    val person: MvPersonPayload? = null,
    val note: MvNotePayload? = null,
    val finance: MvFinancePayload? = null
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("kind", kind)
        if (folderId != null) put("folderId", folderId) else put("folderId", JSONObject.NULL)
        put("title", title)
        put("tags", JSONArray(tags))
        put("favorite", favorite)
        if (notes.isNotBlank()) put("notes", notes)
        put("createdAt", createdAt)
        put("updatedAt", updatedAt)
        if (!deletedAt.isNullOrBlank()) put("deletedAt", deletedAt) else put("deletedAt", JSONObject.NULL)
        if (file != null) put("file", file.toJson())
        if (password != null) put("password", password.toJson())
        if (person != null) put("person", person.toJson())
        if (note != null) put("note", note.toJson())
        if (finance != null) put("finance", finance.toJson())
    }

    companion object {
        fun fromJson(o: JSONObject): MvItem {
            val tagArr = o.optJSONArray("tags")
            val tags = if (tagArr != null) {
                (0 until tagArr.length()).mapNotNull { tagArr.optString(it).ifBlank { null } }
            } else emptyList()
            return MvItem(
                id = o.optString("id"),
                kind = o.optString("kind", "note"),
                folderId = if (o.isNull("folderId")) null else o.optString("folderId").ifEmpty { null },
                title = o.optString("title", "Untitled"),
                tags = tags,
                favorite = o.optBoolean("favorite", false),
                notes = o.optString("notes"),
                createdAt = o.optString("createdAt"),
                updatedAt = o.optString("updatedAt"),
                deletedAt = if (o.isNull("deletedAt")) null else o.optString("deletedAt").ifEmpty { null },
                file = o.optJSONObject("file")?.let { MvFilePayload.fromJson(it) },
                password = o.optJSONObject("password")?.let { MvPasswordPayload.fromJson(it) },
                person = o.optJSONObject("person")?.let { MvPersonPayload.fromJson(it) },
                note = o.optJSONObject("note")?.let { MvNotePayload.fromJson(it) },
                finance = o.optJSONObject("finance")?.let { MvFinancePayload.fromJson(it) }
            )
        }
    }
}

data class MvManifest(
    val vaultName: String,
    val role: String = "primary",
    val folders: List<MvFolder> = emptyList(),
    val items: List<MvItem> = emptyList()
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("vaultName", vaultName)
        put("role", role)
        put("folders", JSONArray().apply { folders.forEach { put(it.toJson()) } })
        put("items", JSONArray().apply { items.forEach { put(it.toJson()) } })
    }

    companion object {
        fun fromJson(o: JSONObject): MvManifest {
            val fArr = o.optJSONArray("folders") ?: JSONArray()
            val iArr = o.optJSONArray("items") ?: JSONArray()
            return MvManifest(
                vaultName = o.optString("vaultName", "MV Vault"),
                role = o.optString("role", "primary"),
                folders = (0 until fArr.length()).map { MvFolder.fromJson(fArr.getJSONObject(it)) },
                items = (0 until iArr.length()).map { MvItem.fromJson(iArr.getJSONObject(it)) }
            )
        }
    }
}
