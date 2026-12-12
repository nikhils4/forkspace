import SwiftUI

/// The sidebar: what's running right now, your projects, and what just happened.
struct Drawer: View {
    @Environment(Link.self) private var link
    @Environment(Router.self) private var router
    @State private var offset: CGFloat = 0

    private let width: CGFloat = 316

    var body: some View {
        ZStack(alignment: .leading) {
            if router.drawer {
                Color.black.opacity(0.28)
                    .ignoresSafeArea()
                    .onTapGesture { close() }
                    .transition(.opacity)
                panel
                    .frame(width: width)
                    .background(Color.fsPage)
                    .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: 22, topTrailingRadius: 22, style: .continuous))
                    .shadow(color: .black.opacity(0.2), radius: 24, x: 6)
                    .offset(x: min(0, offset))
                    .gesture(DragGesture().onChanged { offset = $0.translation.width }.onEnded { v in
                        if v.translation.width < -80 { close() }
                        withAnimation(.snappy) { offset = 0 }
                    })
                    .transition(.move(edge: .leading))
                    .ignoresSafeArea(edges: .bottom)
                    .accessibilityAddTraits(.isModal)
                    .accessibilityAction(.escape) { close() }
            }
        }
        .animation(.snappy(duration: 0.3), value: router.drawer)
    }

    private func close() { withAnimation(.snappy) { router.drawer = false } }

    private var panel: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                Button {
                    router.drawer = false
                    router.compose = ComposeRequest()
                } label: {
                    Label("New agent", systemImage: "plus")
                        .font(.fs(.subheadline).weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 11)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.roundedRectangle(radius: 12))

                SidebarContent(compact: true)

                section("Activity", count: nil) {
                    if link.activity.isEmpty {
                        Text("Things your agents do show up here.").font(.fs(.footnote)).foregroundStyle(.secondary)
                    }
                    ForEach(link.activity.prefix(40)) { e in
                        row(e.agent) {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: StageStyle.of(e.stage).icon)
                                    .font(.fs(.caption))
                                    .foregroundStyle(StageStyle.of(e.stage).color)
                                    .frame(width: 16)
                                    .padding(.top, 2)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(e.title).font(.fs(.footnote).weight(.medium)).lineLimit(1)
                                    Text(e.text).font(.fs(.caption)).foregroundStyle(.secondary).lineLimit(2)
                                }
                                Spacer(minLength: 0)
                                Text(Fmt.ago(e.at)).font(.fs(.caption2)).foregroundStyle(.tertiary)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(LinearGradient(colors: [Color(red: 0.6, green: 0.65, blue: 1), Color(red: 0.42, green: 0.38, blue: 1)], startPoint: .topLeading, endPoint: .bottomTrailing))
                Image(systemName: "laptopcomputer").foregroundStyle(.white).font(.system(size: 16, weight: .semibold))
            }
            .frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(link.demo ? "Demo Mac" : link.macName).font(.fs(.headline)).lineLimit(1)
                HStack(spacing: 5) {
                    Circle().fill(link.status == .online ? .green : link.status == .connecting ? .yellow : .gray).frame(width: 7, height: 7)
                    Text(link.status == .online ? "Connected" : link.status == .connecting ? "Connecting" : link.status == .macAway ? "Away" : "Offline")
                        .font(.fs(.caption)).foregroundStyle(.secondary)
                }
            }
            Spacer()
            Button { close() } label: {
                Image(systemName: "xmark").font(.fs(.footnote).weight(.bold)).foregroundStyle(.secondary)
                    .frame(width: 30, height: 30)
                    .background(Color.fsRaised, in: Circle())
            }
            .accessibilityLabel("Close")
        }
        .padding(.top, 8)
    }

    private func section<C: View>(_ title: String, count: Int?, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title.uppercased()).font(.fs(.caption).weight(.semibold)).foregroundStyle(.secondary)
                if let count, count > 0 { Text("\(count)").font(.fs(.caption).weight(.semibold).monospacedDigit()).foregroundStyle(.secondary) }
            }
            content()
        }
    }

    private func row<C: View>(_ agent: String, @ViewBuilder content: () -> C) -> some View {
        Button {
            router.open(.agent(agent))
        } label: {
            content()
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
