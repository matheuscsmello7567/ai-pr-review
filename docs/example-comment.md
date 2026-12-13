<!-- ai-pr-review -->
## 🤖 AI review

The new endpoint stores the uploaded file before checking its size, and one error path swallows the exception.

### **HIGH** `src/upload.ts:42` File size is checked after the write

`saveUpload()` writes the whole body to disk and only then compares it with `MAX_BYTES`, so a client can fill the disk with one request.

```
if (Number(req.headers["content-length"]) > MAX_BYTES) {
  return res.status(413).end();
}
```

### **MEDIUM** `src/upload.ts:57` Error is swallowed

The `catch` block returns 200 without logging, so a failed upload looks like a success.

> 1 finding(s) below `min-severity` not shown.

<details><summary>Files not reviewed (1)</summary>

- `package-lock.json`: ignored by the `ignore` input

</details>

<sub>3 file(s) reviewed with `claude-opus-5-5` · estimated cost $0.0412</sub>

---
<sub>Posted by ai-pr-review. The model may be wrong; nothing it suggests is run automatically. This comment is updated on every push.</sub>
