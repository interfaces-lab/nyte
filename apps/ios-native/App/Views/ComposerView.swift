import NyteKit
import PhotosUI
import SwiftUI
import UIKit

private struct UploadedPreview: Identifiable {
    let attachment: ChatAttachment
    let image: UIImage

    var id: String { attachment.id }
}

struct ComposerView: View {
    @Environment(\.colorScheme) private var colorScheme

    var placeholder: String = "Message Nyte…"
    let isRunning: Bool
    let isSending: Bool
    let onSend: (String, [ChatAttachment]) async -> Void
    let onStop: () async -> Void
    let onUpload: ((Data, String, String) async throws -> ChatAttachment)?

    @State private var draft = ""
    @State private var pickedPhoto: PhotosPickerItem?
    @State private var uploading = false
    @State private var uploadError: String?
    @State private var previews: [UploadedPreview] = []

    private var hasContent: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !previews.isEmpty
    }

    var body: some View {
        VStack(spacing: 8) {
            if let uploadError {
                Text(uploadError)
                    .font(NyteType.footnote)
                    .foregroundStyle(NyteColors.danger(colorScheme))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, NyteGrid.outerMargin)
            }

            VStack(alignment: .leading, spacing: 8) {
                if !previews.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(previews) { preview in
                                ZStack(alignment: .topTrailing) {
                                    Image(uiImage: preview.image)
                                        .resizable()
                                        .scaledToFill()
                                        .frame(width: 52, height: 52)
                                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                                .stroke(NyteColors.border(colorScheme), lineWidth: 1)
                                        )

                                    Button {
                                        previews.removeAll { $0.id == preview.id }
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 16))
                                            .foregroundStyle(.white, Color.black.opacity(0.65))
                                    }
                                    .offset(x: 5, y: -5)
                                }
                            }
                        }
                        .padding(.top, 6)
                        .padding(.horizontal, 4)
                    }
                }

                HStack(alignment: .bottom, spacing: 10) {
                    if onUpload != nil {
                        let busy = uploading
                        let tint = NyteColors.muted(colorScheme)
                        let fill = NyteColors.fill(colorScheme)
                        PhotosPicker(selection: $pickedPhoto, matching: .images) {
                            Group {
                                if busy {
                                    ProgressView()
                                        .controlSize(.small)
                                } else {
                                    Image(systemName: "plus")
                                        .font(.system(size: 15, weight: .semibold))
                                }
                            }
                            .foregroundStyle(tint)
                            .frame(width: 32, height: 32)
                            .background(fill, in: Circle())
                        }
                        .disabled(uploading)
                        .accessibilityLabel("Attach photo")
                    }

                    TextField(placeholder, text: $draft, axis: .vertical)
                        .font(NyteType.body)
                        .foregroundStyle(NyteColors.foreground(colorScheme))
                        .lineLimit(1...6)
                        .padding(.vertical, 6)
                        .padding(.leading, onUpload == nil ? 8 : 0)

                    actionButton
                }
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 7)
            .nyteGlass(in: RoundedRectangle(cornerRadius: NyteRadii.composer, style: .continuous))
            .shadow(
                color: colorScheme == .dark ? Color.black.opacity(0.32) : Color.black.opacity(0.08),
                radius: 14,
                x: 0,
                y: 4
            )
            .padding(.horizontal, NyteGrid.outerMargin)
            .padding(.top, 6)
            .padding(.bottom, 10)
        }
        .onChange(of: pickedPhoto) {
            guard let pickedPhoto else { return }
            self.pickedPhoto = nil
            Task { await handlePhoto(pickedPhoto) }
        }
    }

    @ViewBuilder
    private var actionButton: some View {
        if isRunning && !hasContent {
            Button {
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                Task { await onStop() }
            } label: {
                Image(systemName: "stop.fill")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 32, height: 32)
                    .background(NyteColors.stop(colorScheme), in: Circle())
            }
            .transition(.scale.combined(with: .opacity))
            .accessibilityLabel("Stop run")
        } else {
            let enabled = hasContent && !isSending && !uploading
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                let text = draft
                let attachments = previews.map(\.attachment)
                draft = ""
                previews.removeAll()
                Task { await onSend(text, attachments) }
            } label: {
                Group {
                    if isSending {
                        ProgressView()
                            .scaleEffect(0.72)
                            .tint(.white)
                    } else {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(enabled ? .white : NyteColors.tertiary(colorScheme))
                    }
                }
                .frame(width: 32, height: 32)
                .background(
                    enabled
                        ? NyteColors.primaryButton(colorScheme)
                        : NyteColors.fill(colorScheme),
                    in: Circle()
                )
            }
            .disabled(!enabled)
            .animation(.spring(duration: 0.22, bounce: 0.15), value: enabled)
            .accessibilityLabel("Send message")
        }
    }

    private func handlePhoto(_ item: PhotosPickerItem) async {
        guard let onUpload else { return }
        uploading = true
        uploadError = nil
        defer { uploading = false }
        do {
            guard let data = try await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data),
                  let jpeg = image.jpegData(compressionQuality: 0.85)
            else { return }
            let attachment = try await onUpload(jpeg, "photo-\(Int(Date().timeIntervalSince1970)).jpg", "image/jpeg")
            withAnimation(.spring(duration: 0.25)) {
                previews.append(UploadedPreview(attachment: attachment, image: image))
            }
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            uploadError = error.localizedDescription
        }
    }
}
