import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NetCareMarker } from "./NetCareMarker";
import { netCareDayForActivities, netCareDetail } from "@/lib/overview-netcare";

const day = netCareDayForActivities({ id: "veld", case_nummer: "CIRCET-SNZ-0204405", station_naam: "Veldlaan 1", opdrachtgever_id: "circet" }, "Circet", { jaar: 2027, wnr: 8, dag: 3 }, ["NetCare / schakelen LS", "NetCare / schakelen MS"])!;

describe("NetCare text marker", () => {
  it("has one focusable N and Dutch date/site/voltage details without starting row drag or navigation", () => {
    const click = vi.fn(), down = vi.fn();
    render(<div onClick={click} onMouseDown={down}><NetCareMarker days={[day]} /></div>);
    const marker = screen.getByRole("button", { name: netCareDetail(day) });
    expect(marker.textContent).toBe("N");
    expect(marker).toHaveAttribute("title", netCareDetail(day));
    marker.focus();
    expect(marker).toHaveFocus();
    fireEvent.mouseDown(marker);
    fireEvent.click(marker);
    expect(click).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
    expect(screen.getByText("NetCare · geplande datums")).toBeVisible();
    expect(screen.getByText(netCareDetail(day))).toBeVisible();
  });
});